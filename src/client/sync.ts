import {
  fold,
  knowledgeResult,
  leadReply,
  leadRefs,
  sendSuggestion,
  type PendingItem,
  procedureVote,
  querySchema,
  submission,
  type KnowledgeQuery,
  type KnowledgeResult,
} from '../shared/claims.js'
import { catalogPage } from '../shared/learning.js'
import { networkView, networkQuery, type NetworkQuery } from '../shared/network.js'
import { semanticFrame, intents, type Frame } from './frame.js'
import { invalidDefinition, nameForm } from '../shared/naming.js'
import { z } from 'zod'
import { feedback, record } from './dashboard.js'
import type { Personal } from './local.js'
import {
  batchSchema,
  checkUrl,
  proposal,
  published,
  fp,
  type Published,
  type Problem,
} from '../shared/method.js'
import { outcome, planSchema, requestGoal, trial, type Goal } from '../shared/plan.js'
import { compact, use } from './intent.js'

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
    dictVersion: z.string().min(1),
    protocol: z.literal(2),
    scopedKnowledge: z.boolean().optional(),
    idleLeads: z.boolean().optional(),
    implicitUsage: z.boolean().optional(),
    conceptChecks: z.boolean().optional(),
    teamNetwork: z.boolean().optional(),
    workflows: z.boolean().optional(),
    catalogCursor: z.int().nonnegative().default(0),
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
  scoped = false
  idleLeads = false
  teamNetwork = false
  implicitUsage = false
  conceptChecks = false
  workflows = false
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
    const resp = await fetch(this.endpoint + '/v2/' + path, {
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
  async network(input: NetworkQuery, signal?: AbortSignal) {
    const team = this.local.library
    const valid = () =>
      this.online &&
      this.teamNetwork &&
      !!team &&
      this.local.library === team &&
      !this.mismatch &&
      !this.controller.signal.aborted &&
      !signal?.aborted
    if (!valid()) throw Error('team graph unavailable')
    const graph = networkView.parse(await this.request('network', networkQuery.parse(input), 8000, signal))
    if (!valid() || graph.team !== team) throw Error('team graph changed')
    return graph
  }
  async pull() {
    const l = this.local
    const meta = serviceMeta.parse(await this.request('bootstrap'))
    this.mismatch = !!l.library && meta.teamId !== l.library
    l.bind(meta.teamId)
    this.directPublication = !!meta.directPublication
    this.timed = !!meta.timedBans
    this.scoped = !!meta.scopedKnowledge
    this.idleLeads = !!meta.idleLeads
    this.teamNetwork = !!meta.teamNetwork
    this.implicitUsage = !!meta.implicitUsage
    this.conceptChecks = !!meta.conceptChecks
    this.workflows = !!meta.workflows
    if (this.workflows && !l.value('workflows:' + l.library))
      l.tx(() => {
        l.set('scoped:' + l.library, '0')
        l.set('workflows:' + l.library, '1')
      })
    // A previous client may have advanced past details it did not understand.
    // Replay the feed, retaining the existing outbox and its receipts.
    if (this.conceptChecks && !l.value('checks:' + l.library))
      l.tx(() => {
        l.set('scoped:' + l.library, '0')
        l.set('checks:' + l.library, '1')
      })
    if (this.idleLeads && !l.value('leads:' + l.library)) {
      l.tx(() => {
        l.claims.reset()
        l.set('leads:' + l.library, '1')
      })
    }
    if (this.timed) l.timedSnapshot()
    l.expireCooldowns()
    let reset = l.value('epoch') !== meta.epoch || Number(l.value('through')) > meta.cursor
    if (reset || Number(l.value('catalog:' + l.library)) > meta.catalogCursor)
      l.tx(() => {
        l.claims.reset()
        l.run('DELETE FROM family_cache WHERE library=?', l.library)
        l.set('catalog:' + l.library, '0')
      })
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
      if (!batch.more) {
        // Directory hints are optional. A newer entry type must not hold back revocations or delivery.
        try {
          await this.directory(meta.catalogCursor)
        } catch {
          l.count('directoryDeferred')
        }
        return
      }
    }
    throw Error('more changes')
  }
  private async directory(cursor: number) {
    const l = this.local,
      library = l.library,
      tag = 'catalog:' + library
    for (let i = 0; i < 4; i++) {
      const after = Number(l.value(tag))
      if (after >= cursor) break
      const page = catalogPage.parse(await this.request('catalog?after=' + after))
      if (
        l.library !== library ||
        page.through <= after ||
        page.entries.at(-1)?.n !== page.through ||
        page.entries.some((r, i) => r.n <= (page.entries[i - 1]?.n ?? after))
      )
        throw Error('invalid directory')
      l.tx(() => {
        for (const item of page.entries) {
          if (!item.definition || item.state === 'retired' || item.state === 'contested')
            l.run('DELETE FROM family_cache WHERE library=? AND id=?', library, item.id)
          else
            l.run(
              'INSERT OR REPLACE INTO family_cache VALUES(?,?,?,?,?)',
              library,
              item.id,
              item.rev,
              item.state,
              JSON.stringify(item.definition),
            )
        }
        l.set(tag, String(page.through))
      })
      if (!page.more) break
    }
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
  private async proofs() {
    const l = this.local
    for (const r of l.rows(
      `SELECT p.s,p.hash,p.verdict,p.origin,p.id AS original,p.revision AS rev,t.id,t.revision
      FROM proof_queue p JOIN ownership w ON w.s=p.s LEFT JOIN team t ON t.hash=p.hash
      WHERE w.library=? AND (t.id IS NOT NULL OR p.id IS NOT NULL) LIMIT 32`,
      l.library,
    )) {
      if (l.privateMode(r.s)) continue
      if (r.id && (!r.original || (r.id === r.original && r.revision === r.rev))) {
        const proof = outcome.parse({
          id: r.id,
          revision: r.revision,
          installation: l.origin,
          hash: r.hash,
          protocol: 'synap.paired/1',
          origin: r.origin,
          verdict: r.verdict,
        })
        const reply = await this.request('outcomes', proof)
        if (!['recorded', 'duplicate', 'stale'].includes(reply?.state)) continue
      }
      l.run('DELETE FROM proof_queue WHERE s=? AND hash=? AND verdict=?', r.s, r.hash, r.verdict)
    }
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
          this.mark(
            r.request,
            (await this.request('trials', z.union([trial, procedureVote]).parse(JSON.parse(r.body)))).state,
          )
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
  private async syncClaims() {
    const l = this.local,
      library = l.library
    const pull = async () => {
      for (let page = 0; page < 16; page++) {
        const data = await this.request(
          'knowledge?after=' + l.claims.cursor + (this.idleLeads ? '&leads=1&checks=1&flows=1' : ''),
        )
        if (l.library !== library || l.claims.apply(data, l.value('epoch'))) break
      }
    }
    await pull()
    let changed = false
    if (this.implicitUsage) {
      for (const item of l.rows('SELECT request FROM usage_correction WHERE library=? LIMIT 16', library)) {
        if (l.library !== library || this.controller.signal.aborted) return
        const result = await this.request('contributions', { origin: l.origin, correct: item.request })
        if (result?.accepted === true)
          l.run('DELETE FROM usage_correction WHERE request=? AND library=?', item.request, library)
        changed = true
      }
    }
    for (const row of l.claims.pending()) {
      if (
        this.controller.signal.aborted ||
        l.library !== library ||
        !l.belongs(row.s) ||
        l.privateMode(row.s)
      )
        continue
      const data = submission.parse({
        origin: l.origin,
        request: row.request,
        at: row.at,
        claim: JSON.parse(row.body),
      })
      const answer = z
        .object({ status: z.enum(['published', 'exists', 'held', 'invalid']) })
        .parse(await this.request('knowledge', data))
      l.run(
        'UPDATE scope_queue SET state=? WHERE request=? AND library=?',
        answer.status,
        row.request,
        library,
      )
      changed = true
    }
    if (this.idleLeads)
      for (const row of l.leads.pending(this.implicitUsage, this.conceptChecks, this.workflows)) {
        if (
          this.controller.signal.aborted ||
          l.library !== library ||
          !l.belongs(row.s) ||
          l.privateMode(row.s)
        )
          continue
        if (!l.get("SELECT 1 FROM lead_queue WHERE request=? AND state='queued'", row.request)) continue
        const data = sendSuggestion.parse({
          request: row.request,
          origin: l.origin,
          at: row.at,
          lead: {
            summary: row.summary,
            grade: row.grade,
            ...(row.pattern ? { usage: JSON.parse(row.pattern) } : {}),
          },
        })
        const reply = z
          .strictObject({
            status: z.enum(['published', 'exists', 'held', 'invalid']),
            id: z.uuid().nullable().optional(),
          })
          .parse(await this.request(row.pattern ? 'contributions' : 'leads', data))
        if (l.library !== library || l.privateMode(row.s) || this.controller.signal.aborted) return
        if (!reply.id && ['published', 'exists'].includes(reply.status)) throw Error('missing lead id')
        l.run(
          "UPDATE lead_queue SET state=?,node=? WHERE request=? AND state='queued'",
          reply.status,
          reply.id ?? null,
          row.request,
        )
        if (reply.id && ['published', 'exists'].includes(reply.status))
          l.run(
            "UPDATE lead_queue SET state='exists',node=? WHERE digest=? AND state='queued' AND s IN(SELECT s FROM ownership WHERE library=?)",
            reply.id,
            row.digest,
            library,
          )
        changed = true
      }
    if (changed) await pull()
  }
  // Refresh one page before the first step. Apply only if a parallel sync
  // hasn't advanced or reset the feed while the response was in flight.
  async refreshLeads(s: string) {
    const l = this.local,
      team = l.library,
      epoch = l.value('epoch'),
      after = l.claims.cursor
    if (!this.idleLeads || !this.online || !team || !epoch || !l.belongs(s) || l.privateMode(s)) return
    try {
      const page = await this.request(
        'knowledge?after=' + after + '&leads=1&checks=1&flows=1',
        undefined,
        500,
      )
      if (
        !this.controller.signal.aborted &&
        l.library === team &&
        epoch === l.value('epoch') &&
        l.claims.cursor === after &&
        page?.sequence > after
      )
        l.claims.apply(page, epoch)
    } catch {
      /* Offline selection never authorizes injection. */
    }
  }
  async recallLeads(
    s: string,
    refs: { id: string; rev: number }[],
    signal?: AbortSignal,
  ): Promise<PendingItem[]> {
    const l = this.local,
      team = l.library
    const safe = () =>
      !!team &&
      team === l.library &&
      l.belongs(s) &&
      !l.privateMode(s) &&
      !this.mismatch &&
      !signal?.aborted &&
      !this.controller.signal.aborted
    if (!this.idleLeads || !refs.length || !safe()) return []
    try {
      const input = leadRefs.parse({ refs })
      const { epoch, sequence, pending } = leadReply.parse(
        await this.request('leads/recall', input, 650, signal),
      )
      if (
        !safe() ||
        epoch !== l.value('epoch') ||
        pending.length !== refs.length ||
        pending.some((t) => !refs.some((r) => r.id === t.id && r.rev === t.rev))
      )
        return []
      if ((await this.request('validate', { epoch, sequence }, 400, signal))?.current !== true || !safe())
        return []
      return pending
    } catch {
      return []
    }
  }
  async knowledge(s: string, query: KnowledgeQuery, signal?: AbortSignal): Promise<KnowledgeResult> {
    const l = this.local,
      team = l.library
    const safe = () =>
      !l.privateMode(s) &&
      l.belongs(s) &&
      team === l.library &&
      !!team &&
      !this.mismatch &&
      !this.controller.signal.aborted &&
      !signal?.aborted
    const empty: KnowledgeResult = {
      state: 'offline',
      items: [],
      candidates: [],
      hypotheses: [],
      sequence: 0,
      epoch: '00000000-0000-4000-8000-000000000000',
      adviceOnly: true,
    }
    if (!this.scoped || !safe()) return empty
    try {
      const q = querySchema.parse(query)
      const result = knowledgeResult.parse(await this.request('lookup', q, 1600, signal))
      if (
        !safe() ||
        result.epoch !== l.value('epoch') ||
        result.items.some((r) => invalidDefinition(r.claim)) ||
        result.explanation?.entries.some((r) => nameForm(r.subject) === 'clause') ||
        (result.definition && nameForm(result.definition.subject) === 'clause') ||
        result.items.some(
          (r) => fold(r.claim.project) !== fold(q.project) || fold(r.claim.version) !== fold(q.version),
        )
      )
        return empty
      if (result.state !== 'match' && result.items.length) return empty
      if (
        q.workflowRef &&
        (result.chain ||
          result.pending?.length !== 1 ||
          result.pending[0].id !== q.workflowRef.id ||
          result.pending[0].rev !== q.workflowRef.rev ||
          !result.pending[0].usage?.workflow)
      )
        return { ...empty, state: 'stale' }
      if (result.explanation) {
        const { entries, status } = result.explanation
        const single = entries.length === 1
        if (
          q.transferOnly ||
          q.purpose !== 'explain' ||
          q.terms.length !== 1 ||
          result.items.length ||
          result.chain ||
          single !== (status === 'single') ||
          (single ? 'match' : 'insufficient') !== result.state ||
          entries.some((e) => e.condition && !q.given?.map(fold).includes(fold(e.condition))) ||
          !entries.some((e) => [fold(e.subject), fold(e.value)].includes(fold(q.terms[0])))
        )
          return empty
      }
      if (
        result.definition &&
        (q.transferOnly ||
          !q.project ||
          q.terms.length !== 1 ||
          fold(result.definition.subject) !== fold(q.terms[0]) ||
          result.state !== 'insufficient' ||
          !result.candidates.some((x) => fold(x) === fold(result.definition!.value)))
      )
        return empty
      if (
        q.transferOnly &&
        (result.state === 'match' ||
          result.items.length ||
          result.preferred ||
          result.comparison ||
          result.experiment)
      )
        return empty
      const stamp = { epoch: result.epoch, sequence: result.sequence }
      if ((await this.request('validate', stamp, 800, signal))?.current !== true || !safe())
        return { ...empty, state: 'stale' }
      return result
    } catch {
      return empty
    }
  }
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
          await this.proofs()
          if (this.scoped)
            try {
              await this.syncClaims()
            } catch {
              this.local.count('knowledgeDeferred')
            }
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
  async recall(s: string, frame: Frame, timeout = 300, external?: AbortSignal): Promise<string> {
    if (!this.local.belongs(s) || this.local.privateMode(s)) return ''
    const checked = semanticFrame.safeParse(frame)
    if (!checked.success) return ''
    frame = checked.data
    if (frame.reset) this.forget(s)
    const request = intents(frame)
    const bookmark = this.resumes.get(s)
    const actual = frame.continuation?.kind === 'observed' ? frame.continuation.when : undefined
    if (bookmark && bookmark.until > Date.now() && actual) {
      const missing = [...new Set([...bookmark.goal.missing, ...(frame.missing ?? [])])]
      const continued = requestGoal.safeParse({
        ...bookmark.goal,
        missing,
        exclude: [
          ...new Set([
            ...bookmark.goal.exclude,
            ...request.flatMap((r) => r.exclude),
            ...(frame.exclude ?? []),
          ]),
        ],
        follow: { ...bookmark.ref, when: actual },
      })
      if (!continued.success) return ''
      request.splice(0, request.length, continued.data)
    } else if (bookmark && bookmark.until <= Date.now()) this.resumes.delete(s)
    // Keep explicit user goals first. Only the controlled port leaves the client.
    const when = this.local.pendingPort(s)
    if (
      when &&
      request.length < 3 &&
      !request.some((g) => g.problem === 'toolStatus') &&
      !frame.exclude?.includes('toolStatus') &&
      !frame.goals.some((g) => g.problem === 'toolStatus' && ['denied', 'retracted'].includes(g.kind))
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
          this.local.register(s)
          this.local.run('INSERT OR IGNORE INTO semantic_use VALUES(?)', s)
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
