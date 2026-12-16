import { language } from '../shared/language.js'
import { z } from 'zod'
import { feedback, record } from './dashboard.js'
import type { Personal } from './local.js'
import {
  batchSchema,
  checkUrl,
  dictVersion,
  proposal,
  published,
  fp,
  type Published,
  type Problem,
} from '../shared/method.js'
import { planSchema, requestGoal, trial, type Goal } from '../shared/plan.js'
import { intents, compact, continuedObservation, missingConditions, use } from './intent.js'
import { actionsFor, privateText, secret } from './observe.js'
const receipt = z.strictObject({ request: z.uuid(), state: z.string(), target: z.uuid().nullable() })
const status = z.strictObject({
  active: z.array(z.strictObject({ id: z.uuid(), revision: z.int() })),
  receipts: z.array(receipt),
})
const states = new Set([
  'published',
  'exists',
  'banned',
  'stale',
  'merged',
  'reported',
  'recorded',
  'duplicate',
  'rejected',
  'pending',
  'hold',
])
export const serviceMeta = z
  .object({
    teamId: z.uuid().optional(),
    epoch: z.uuid(),
    cursor: z.int().nonnegative(),
    dictVersion: z.literal(dictVersion),
    protocol: z.literal(1),
    timedBans: z.boolean().optional(),
    directPublication: z.boolean().optional(),
  })
  .transform((m) => ({ ...m, teamId: m.teamId ?? m.epoch }))
export class Sync {
  endpoint: string
  online = false
  mismatch = false
  private readonly recent = new Map<string, { key: string; until: number }>()
  private timed = false
  directPublication?: boolean
  private busy?: Promise<void>
  private controller = new AbortController()
  private readonly resumes = new Map<
    string,
    { goal: Goal; ref: Omit<NonNullable<Goal['follow']>, 'when'>; until: number }
  >()
  private readonly injected = new Map<string, Set<string>>()
  constructor(
    readonly local: Personal,
    url: string,
  ) {
    this.endpoint = checkUrl(url)
  }
  async finish() {
    this.stop()
    await this.busy
  }
  stop() {
    this.controller.abort()
  }
  async request(path: string, data?: unknown, ms = 6000, signal?: AbortSignal) {
    this.controller.signal.throwIfAborted()
    const resp = await fetch(this.endpoint + '/v1/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        'Content-Type': 'application/json',
        'x-synap-cooldown': '1',
        ...(this.local.library && path !== 'bootstrap' ? { 'x-synap-team': this.local.library } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(ms), ...(signal ? [signal] : [])]),
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!resp.ok) throw Error('status ' + resp.status)
    const result = await resp.json()
    this.controller.signal.throwIfAborted()
    return result as any
  }
  async pull() {
    const l = this.local
    const meta = serviceMeta.parse(await this.request('bootstrap'))
    this.mismatch = !!l.library && meta.teamId !== l.library
    l.bind(meta.teamId)
    this.directPublication = !!meta.directPublication
    this.timed = !!meta.timedBans
    if (this.timed) l.timedSnapshot()
    l.expireCooldowns()
    let reset = l.value('epoch') !== meta.epoch || Number(l.value('through')) > meta.cursor
    for (let i = 0; i < 32; i++) {
      const after = Number(l.value('through'))
      const batch = batchSchema.parse(
        await this.request(
          reset
            ? 'snapshot'
            : 'changes?epoch=' +
                l.value('epoch') +
                '&after=' +
                after +
                (l.value('cold') === '1' ? '&cold=1' : ''),
        ),
      )
      if (batch.epoch !== meta.epoch || (!reset && batch.through < after)) throw Error('invalid cursor')
      l.apply(batch, reset)
      reset = false
      if (!batch.more) return
    }
    throw Error('more changes')
  }
  private mark(request: string, state: string, target?: string | null, confirmed = false) {
    if (!states.has(state)) throw Error('unexpected state')
    this.local.tx(() => {
      feedback(this.local, request, state)
      if (state === 'stale' || state === 'banned') this.local.discardRejectedEvidence(request)
      this.local.run(
        'UPDATE outbox SET state=?,target=?,body=NULL WHERE request=?',
        state,
        target || null,
        request,
      )
      if (confirmed)
        this.local.run(
          "INSERT OR IGNORE INTO acknowledged SELECT request FROM outbox WHERE request=? AND kind='proposal'",
          request,
        )
    })
  }
  async push() {
    const l = this.local
    const pending = l.rows(
      "SELECT request FROM outbox WHERE request IN (SELECT request FROM destination WHERE library=(SELECT v FROM kv WHERE k='library')) AND state IN ('pending','hold') ORDER BY created LIMIT 64 OFFSET ?",
      Number(l.value('receiptOffset')),
    )
    l.set('receiptOffset', pending.length === 64 ? String(Number(l.value('receiptOffset')) + 64) : '0')
    if (pending.length) {
      const res = status.parse(
        await this.request('status', { ids: [], requests: pending.map((r) => r.request) }),
      )
      for (const r of res.receipts) this.mark(r.request, r.state, r.target, true)
    }
    const todo = l
      .rows(
        "SELECT * FROM outbox WHERE request IN (SELECT request FROM destination WHERE library=(SELECT v FROM kv WHERE k='library')) AND state='queued' ORDER BY created LIMIT 32",
      )
      .filter((r) => !l.privateMode(r.s))
    const fresh = (r: any) =>
      !l.privateMode(r.s) && l.get("SELECT 1 FROM outbox WHERE state='queued' AND request=?", r.request)
    const hashes = []
    for (const r of todo) {
      if (r.kind === 'trial') {
        if (fresh(r))
          this.mark(r.request, (await this.request('trials', trial.parse(JSON.parse(r.body)))).state)
      } else if (r.kind === 'report') {
        this.mark(r.request, 'stale')
      } else if (l.get('SELECT 1 FROM banned WHERE hash=?', r.hash)) this.mark(r.request, 'banned')
      else hashes.push(r.hash)
    }
    if (!hashes.length) return
    const known = await this.request('check', { hashes })
    for (const r of todo) {
      if (!fresh(r) || r.kind !== 'proposal') continue
      const state = known[r.hash]
      if (['pending', 'hold', 'exists', 'rejected'].includes(state)) {
        // Retrieve our own receipt after a dropped ACK; never resend another author's body.
        const response = status.parse(await this.request('status', { ids: [], requests: [r.request] }))
        if (response.receipts[0])
          this.mark(r.request, response.receipts[0].state, response.receipts[0].target, true)
        else this.mark(r.request, state === 'rejected' ? 'rejected' : 'exists')
        continue
      }
      if (state !== 'missing') {
        this.mark(r.request, state)
        continue
      }
      const { verifiedAt, ...payload } = JSON.parse(r.body)
      const item = proposal.parse({
        ...payload,
        requestId: r.request,
        ...(this.timed ? { verifiedAt: verifiedAt ?? r.created } : {}),
      })
      if (fp(item.method) !== r.hash) throw Error('invalid local hash')
      const [answer] = await this.request('proposals', { installation: l.origin, items: [item] })
      if (answer?.request !== r.request) throw Error('wrong receipt')
      // Two installations can both see 'missing' before one wins the server transaction.
      if (
        answer.accepted === undefined &&
        ['pending', 'hold', 'published', 'merged'].includes(answer.state)
      ) {
        const receipt = status.parse(await this.request('status', { ids: [], requests: [r.request] }))
          .receipts[0]
        this.mark(r.request, receipt?.state ?? 'exists', receipt?.target, !!receipt)
      } else
        this.mark(
          answer.request,
          answer.accepted === false && ['pending', 'hold'].includes(answer.state) ? 'exists' : answer.state,
          typeof answer.target === 'string' ? answer.target : null,
          answer.accepted === true,
        )
      // Staleness belongs to this proof, not to other sessions with the same fingerprint.
      if (answer.state !== 'stale')
        known[r.hash] = ['pending', 'hold', 'published', 'merged'].includes(answer.state)
          ? 'exists'
          : answer.state
    }
  }
  private warned?: string
  offline() {
    this.online = false
    if (this.controller.signal.aborted) return
    const reason = this.mismatch ? 'wrongLibrary' : 'syncUnavailable'
    if (this.warned !== reason) {
      this.warned = reason
      record(this.local, reason)
    }
  }
  run() {
    if (!this.busy)
      this.busy = (async () => {
        try {
          await this.pull()
          await this.push()
          this.local.set('lastSync', String(Date.now()))
          this.online = true
          this.warned = undefined
        } catch {
          this.offline()
        }
      })().finally(() => {
        this.busy = undefined
      })
    return this.busy
  }
  async find(topic: Problem, signal?: AbortSignal, actions: string[] = []) {
    const cached = this.local.candidates(topic)
    const remote = await this.request(
      'search',
      { problem: topic, actions: actions.slice(0, 8), limit: 8 },
      2500,
      signal,
    )
    const found = published.array().parse(remote)

    const merged = [...found, ...cached.filter((c) => !found.some((f) => f.id === c.id))]
    this.local.count('searches')
    if (!merged.length) return []
    const ok = status.parse(
      await this.request('status', { ids: merged.map((r) => r.id), requests: [] }, 2500, signal),
    )
    const valid = merged.filter(
      (m) =>
        ok.active.some((a) => a.id === m.id && a.revision === m.revision) &&
        !this.local.get(
          "SELECT 1 FROM banned WHERE hash=? UNION SELECT 1 FROM issues JOIN ownership USING(s) WHERE library=(SELECT v FROM kv WHERE k='library') AND hash=? AND blocked=1",
          fp(m.method),
          fp(m.method),
        ),
    )
    this.local.tx(() => {
      for (const r of valid) this.local.add(r)
      for (const old of cached)
        if (!ok.active.some((a) => a.id === old.id && a.revision === old.revision))
          this.local.run('DELETE FROM team WHERE id=? AND revision=?', old.id, old.revision)
      this.local.trim()
      if (valid.length) this.local.count('hits')
    })
    return valid
  }
  forget(s: string) {
    this.recent.delete(s)
    this.injected.delete(s)
    this.resumes.delete(s)
  }
  async recall(s: string, input: string, timeout = 300, external?: AbortSignal): Promise<string> {
    if (this.local.legacy(s) && privateText(input)) this.local.protect(s)
    input = language(input)
    if (
      !this.local.belongs(s) ||
      this.local.privateMode(s) ||
      /本机.{0,20}(多少|版本|路径|目录|地址|端口号|配置是)/.test(input)
    )
      return ''
    if (secret(input) || /#synap-[a-f0-9]{8}-[AB]\b/.test(input)) return ''
    const request = intents(input)
    const bookmark = this.resumes.get(s),
      actual = continuedObservation(input)
    if (bookmark && bookmark.until > Date.now() && actual) {
      const missing = [...new Set([...bookmark.goal.missing, ...missingConditions(input)])]
      const continued = requestGoal.safeParse({
        ...bookmark.goal,
        missing,
        exclude: [
          ...new Set([
            ...bookmark.goal.exclude,
            ...request.flatMap((r) => r.exclude),
            ...(/(?:已禁用|未参与|排除|不考虑|不经过|绕过|关闭|未使用).{0,4}缓存|缓存.{0,3}(?:已禁用|未参与|关闭|未使用)/.test(
              input,
            )
              ? ['cache']
              : []),
          ]),
        ],
        follow: { ...bookmark.ref, when: actual },
      })
      if (!continued.success) return ''
      request.splice(0, request.length, continued.data)
    } else if (
      bookmark &&
      (bookmark.until <= Date.now() || /换个问题|结束排查|无法控制|重新开始/.test(input))
    )
      this.resumes.delete(s)
    // Keep explicit user goals first. Only the controlled port leaves the client.
    const when = this.local.pendingPort(s)
    if (
      when &&
      request.length < 3 &&
      !request.some((g) => g.problem === 'toolStatus') &&
      !/(不问|不查|不看|无需|跳过|忽略).{0,6}(工具|宿主)/.test(input)
    )
      request.push(requestGoal.parse({ problem: 'toolStatus', when, single: true }))
    if (!request.length || this.mismatch) return ''
    const token = JSON.stringify([request, this.local.value('epoch'), this.local.value('through')])
    const last = this.recent.get(s)
    if (last && last.key === token && Date.now() < last.until) {
      this.local.count('repeatSkipped')
      return ''
    }
    this.recent.delete(s)
    const start = performance.now()
    const ms = Math.min(270, timeout)
    const signal = AbortSignal.any([AbortSignal.timeout(ms), ...(external ? [external] : [])])
    const seen = this.injected.get(s) ?? new Set<string>()
    try {
      this.local.count('searches')
      for (let attempt = 0; attempt < 2; attempt++) {
        if (this.local.privateMode(s) || signal.aborted) return ''
        const plan = planSchema.parse(await this.request('plan', { goals: request }, ms, signal))
        if (plan.paths.length !== request.length || this.local.privateMode(s) || signal.aborted) return ''
        const blocked = (row: any) =>
          !!this.local.get(
            "SELECT 1 FROM banned WHERE hash=? UNION SELECT 1 FROM issues JOIN ownership USING(s) WHERE library=(SELECT v FROM kv WHERE k='library') AND hash=? AND blocked=1",
            fp(row.item.method),
            fp(row.item.method),
          )
        const result = compact(plan, seen, blocked)
        if (!result.text) {
          this.local.count('noHint')
          return ''
        }
        const stamp = { epoch: plan.epoch, cursor: plan.cursor, generation: plan.generation }
        const current = await this.request('verify', stamp, ms, signal)
        if (current?.current !== true) continue
        if (
          this.local.privateMode(s) ||
          signal.aborted ||
          performance.now() - start >= Math.min(ms, plan.validFor)
        )
          return ''
        const selected = [...result.chosen.values()]
        if (selected.some(blocked)) return ''
        this.local.tx(() => {
          this.local.run('DELETE FROM anchors WHERE s=?', s)
          for (const row of selected) this.local.add(row.item)
          this.local.trim()
          const concrete = selected.filter((step) => !step.conditional)
          if (concrete.length === 1) this.local.anchor(s, concrete[0].item.method.problem, [concrete[0].item])
          this.local.count('hits')
          this.local.count('recalls')
        })
        if (performance.now() - start >= Math.min(ms, plan.validFor)) return ''
        for (const k of result.chosen.keys()) seen.add(k)
        this.injected.set(s, seen)
        this.recent.set(s, { key: token, until: Date.now() + 1500 })
        for (const [i, path] of plan.paths.entries()) {
          if (request[i].follow) {
            this.resumes.delete(s)
            continue
          }
          const [a, b] = path.steps
          if (
            path.reason !== 'awaiting-observation' ||
            !a ||
            !b ||
            !b.link ||
            !seen.has(use(a)) ||
            !seen.has(use(b))
          )
            continue
          const ref = (r: { id: string; revision: number }) => ({ id: r.id, revision: r.revision })
          this.resumes.set(s, {
            goal: request[i],
            ref: { root: ref(a.item), via: ref(b.link), at: ref(b.item) },
            until: Date.now() + 300000,
          })
          break
        }
        return result.text
      }
      return ''
    } catch {
      return ''
    }
  }
}
