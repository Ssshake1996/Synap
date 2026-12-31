import { randomUUID } from 'node:crypto'
import { workflow, shape } from '../client/workflow.js'
import { finalChecks } from '../shared/workflow.js'
import { bareLookup } from '../client/discovery.js'
import { saveDiscoveries } from '../client/concepts.js'
import { localOrigin, localPairs } from '../client/explorer.js'
import { deniedName, safeSource } from '../shared/claims.js'
import { decide, digest, projection, type Digest } from '../client/digest.js'
import { positions } from '../client/objects.js'
import { termName } from '../shared/usage.js'
import type { Personal } from '../client/local.js'
import type { Stage } from '../client/extraction-log.js'
import { messageText, privateText, type Event } from '../client/observe.js'
import { pendingStudy } from '../client/study.js'
import { sha } from '../shared/method.js'

type Header = {
  id: string
  version?: number
  parentSession?: string
  parentSessionId?: string
  delegationDepth?: number
  isSeeded?: boolean
}
export type HistoryAPI = {
  listSessions?: (signal?: AbortSignal) => Promise<{ header: Header }[]>
  readSession?: (id: string) => Promise<{ session: Header; events: Event[]; inheritedEventCount?: number }>
}
const restricted = (h: Header) =>
  !!(h.parentSession || h.parentSessionId || h.delegationDepth || h.isSeeded || h.version !== 4)
function protectedData(value: any): boolean {
  if (typeof value === 'string')
    return /-----BEGIN (?:[A-Z ]+)?PRIVATE KEY|gh[pousr]_[\w-]{18,}|\bsk-[\w-]{12,}|Bearer\s+\S{10,}|(?:密钥|密码|口令|password|passwd|api[-_ ]?key|(?:access|refresh)[_-]?token|authorization)["']?\s*[:=：]\s*["']?[^\s"',}]{5,}|:\/\/[^\s/:]+:[^\s/@]+@/i.test(
      value,
    )
  if (!value || typeof value !== 'object') return false
  return (
    value.private === true ||
    value.isPrivate === true ||
    value.localOnly === true ||
    value.visibility === 'private' ||
    Object.values(value).some(protectedData)
  )
}
const user = (e: Event) => e.type === 'user/message' && e.data?.source?.kind === 'user'
function blocked(e: Event) {
  if (protectedData(e.data)) return true
  if (!user(e)) return false
  const t = messageText(e.data)
  return (
    privateText(t) ||
    /不要记录|不要留存|不要保存|不得分享|勿外传|仅自己|不对外|do not retain|confidential|#synap-[0-9a-f]{8}-[AB]\b/i.test(
      t,
    )
  )
}
type Turn = { events: Event[]; end: number; skip?: string }
function completed(events: Event[], l: Personal) {
  const turns: Turn[] = []
  const pauses = l.rows('SELECT started,ended FROM extraction_pauses')
  let start = 0,
    open = false
  for (const e of events) {
    if (e.type === 'turn/start') {
      start = e.seq
      open = true
    }
    if (e.type !== 'turn/end') continue
    const body = events.slice(start, e.seq + 1)
    const paused = pauses.some(
      ({ started, ended }) =>
        body.some((v) => !Number.isSafeInteger(v.time) || (v.time! >= started && v.time! < ended)) ||
        (body[0].time! < started && e.time! >= ended),
    )
    const skip =
      !open || e.data?.reason?.kind !== 'completed'
        ? 'unfinished'
        : paused
          ? 'paused'
          : body.some((x) => x.surfaceOp?.op === 'replace')
            ? 'changed'
            : !body.some(user)
              ? 'empty'
              : undefined
    turns.push({ events: body, end: e.seq, skip })
    open = false
    start = e.seq + 1
  }
  return turns
}
function priorWindow(l: Personal, id: string, turns: Turn[], i: number) {
  const prior = turns[i - 1]
  return prior &&
    !prior.skip &&
    l.get('SELECT reason FROM learning_handled WHERE s=? AND seq=?', id, prior.end)?.reason !== 'paused'
    ? prior.events
    : undefined
}
type Replay = { s: string; seq: number; proof: string; fingerprint: string }
export class HistoryReader {
  private pending = new Set<string>()
  private listAt = 0
  private controller?: AbortController
  constructor(
    private l: Personal,
    private api: HistoryAPI,
    private infer: (d: Digest, signal: AbortSignal) => Promise<unknown>,
  ) {}
  wake(id: string) {
    if (this.api?.readSession) this.pending.add(id)
  }
  cancel() {
    this.controller?.abort()
  }
  // Explicit, local-only display. Never persist cleartext labels, resolve
  // someone else's evidence, re-run a model, or return a session identifier.
  async explorerNames(key: string, valid = () => true) {
    const l = this.l,
      library = l.library
    const row = localOrigin(l, key)
    if (!row || !this.api?.readSession || !valid()) return []
    try {
      const { session, events, inheritedEventCount } = await this.api.readSession(row.s)
      if (
        !valid() ||
        library !== l.library ||
        session.id !== row.s ||
        restricted(session) ||
        inheritedEventCount ||
        protectedData(session) ||
        events.length > 100000 ||
        events.some((e, i) => e.seq !== i || blocked(e))
      )
        return []
      const current = localOrigin(l, key)
      if (!current || current.s !== row.s || current.upto !== row.upto || current.proof !== row.proof)
        return []
      const all = completed(events, l)
      const i = all.findIndex((t) => t.end === row.upto)
      if (i < 0 || all[i].skip) return []
      const previous = priorWindow(l, row.s, all, i)
      if (sha(JSON.stringify([previous ?? null, all[i].events])) !== row.proof) return []
      const d = digest(all[i].events, previous)
      const p = projection(d)!
      const labels = new Map<string, string>()
      for (const [value, slot] of p.hidden) {
        if (
          !d.goal.includes(slot) ||
          !/^[\p{L}][\p{L}\p{N}_-]{0,23}$/u.test(value) ||
          !safeSource(value) ||
          protectedData(value)
        )
          continue
        labels.set(sha(JSON.stringify([value])), value)
      }
      const pairs = localPairs(l, row)
      if (pairs.some((x) => !labels.has(x.from) || !labels.has(x.to))) return []
      return pairs.map((x) => ({ from: labels.get(x.from)!, to: labels.get(x.to)! }))
    } catch {
      return []
    }
  }
  private preview?: { ticket: string; until: number; library: string; epoch: number; items: Replay[] }
  private async replayInput(row: Replay) {
    const { l } = this
    if (
      !this.api.readSession ||
      !l.autoExtract ||
      l.privateMode(row.s) ||
      !l.belongs(row.s) ||
      !l.get(
        `SELECT 1 FROM usage_origin u JOIN lead_queue q USING(s,fingerprint)
     JOIN sessions x USING(s) JOIN ownership w USING(s) WHERE u.s=? AND u.upto=? AND u.fingerprint=? AND u.proof=?
     AND x.private=0 AND x.parent IS NULL AND w.library=? AND q.state IN ('queued','exists','published')
     AND NOT EXISTS (SELECT 1 FROM usage_origin other WHERE other.s=u.s AND other.upto=u.upto AND other.fingerprint<>u.fingerprint)`,
        row.s,
        row.seq,
        row.fingerprint,
        row.proof,
        l.library,
      )
    )
      return
    const { session, events, inheritedEventCount } = await this.api.readSession(row.s)
    if (
      session.id !== row.s ||
      restricted(session) ||
      inheritedEventCount ||
      protectedData(session) ||
      events.length > 100000 ||
      events.some((e, i) => e.seq !== i || blocked(e))
    )
      return
    const turns = completed(events, l)
    const i = turns.findIndex((t) => t.end === row.seq)
    if (
      i < 0 ||
      turns[i].skip ||
      l.get('SELECT reason FROM learning_handled WHERE s=? AND seq=?', row.s, row.seq)?.reason === 'paused'
    )
      return
    const previous = priorWindow(l, row.s, turns, i)
    if (sha(JSON.stringify([previous ?? null, turns[i].events])) !== row.proof) return
    const d = digest(turns[i].events, previous)
    if (d.candidates?.length && Buffer.byteLength(JSON.stringify(d)) <= 8192) return d
  }
  async previewReplay() {
    const { l } = this
    this.preview = undefined
    const items: Replay[] = [],
      library = l.library,
      epoch = l.get('SELECT max(id) id FROM extraction_pauses').id
    const valid = () =>
      l.autoExtract &&
      library === l.library &&
      l.value('private') !== '1' &&
      epoch === l.get('SELECT max(id) id FROM extraction_pauses').id
    if (valid() && l.study.remaining()) {
      const rows = l.rows(
        `SELECT u.s,u.upto AS seq,u.proof,u.fingerprint FROM usage_origin u
     JOIN ownership w USING(s) JOIN sessions x USING(s) JOIN lead_queue q USING(s,fingerprint)
     WHERE w.library=? AND x.private=0 AND x.parent IS NULL AND q.state IN ('queued','exists','published')
     AND NOT EXISTS (SELECT 1 FROM usage_origin other WHERE other.s=u.s AND other.upto=u.upto AND other.fingerprint<>u.fingerprint)
     AND (NOT EXISTS (SELECT 1 FROM study_metrics m WHERE m.s=u.s AND m.seq=u.upto)
      OR EXISTS (SELECT 1 FROM study_terms t WHERE t.s=u.s AND t.seq=u.upto AND t.proof=u.proof
       AND t.fingerprint=u.fingerprint AND NOT synap_name(json_extract(t.body,'$.name'),json_extract(t.body,'$.via'))))
     AND NOT EXISTS (SELECT 1 FROM study_replay r WHERE r.s=u.s AND r.seq=u.upto AND (r.version=2 AND r.state<>'failed' OR r.state IN('running','queued')))
     GROUP BY u.s,u.upto HAVING count(*)=1 ORDER BY max(q.created) DESC LIMIT 20`,
        library,
      )
      for (const row of rows) {
        if (!valid() || items.length >= Math.min(6, l.study.remaining())) break
        try {
          if (await this.replayInput(row)) items.push(row)
        } catch {
          /* unavailable evidence is never guessed */
        }
      }
    }
    if (!valid() || !items.length) return { count: 0 }
    const ticket = randomUUID()
    this.preview = { ticket, until: Date.now() + 120000, library, items, epoch }
    return { count: items.length, ticket }
  }
  queueReplay(ticket: string) {
    const p = this.preview,
      l = this.l
    if (
      !p ||
      p.ticket !== ticket ||
      p.until < Date.now() ||
      p.library !== l.library ||
      !l.autoExtract ||
      l.value('private') === '1' ||
      p.epoch !== l.get('SELECT max(id) id FROM extraction_pauses').id
    )
      throw Error('expired preview')
    this.preview = undefined
    l.tx(() => {
      for (const r of p.items)
        l.run(
          `INSERT INTO study_replay VALUES(?,?,?,2,'queued')
     ON CONFLICT(s,seq,version) DO UPDATE SET state='queued' WHERE state='failed'`,
          r.s,
          r.seq,
          r.proof,
        )
    })
  }
  private async replayOne(valid: () => boolean, signal: AbortSignal) {
    const { l } = this
    if (!l.study.available()) return false
    const row = l.get(
      `SELECT r.*,u.fingerprint FROM study_replay r JOIN usage_origin u ON u.s=r.s AND u.upto=r.seq AND u.proof=r.proof
     JOIN ownership w ON w.s=r.s WHERE w.library=? AND r.state='queued' AND r.version IN(1,2) LIMIT 1`,
      l.library,
    )
    if (
      !row ||
      !l.run(
        "UPDATE study_replay SET state='running' WHERE s=? AND seq=? AND version=? AND state='queued'",
        row.s,
        row.seq,
        row.version,
      ).changes
    )
      return false
    let state = 'failed'
    const started = Date.now()
    let stage: Stage = 'read'
    try {
      const input = await this.replayInput(row)
      if (!input || !valid() || !l.study.reserve()) return true
      l.count('modelCalls')
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(90000)])
      stage = 'model'
      const answer = await this.infer(input, deadline)
      deadline.throwIfAborted()
      stage = 'recheck'
      if (!valid() || !(await this.replayInput(row)) || !valid()) return true
      stage = answer == null ? 'parse' : 'validate'
      const decision = decide(input, answer)
      stage = 'write'
      if (decision.discoveries)
        l.tx(() =>
          saveDiscoveries(l, row.s, row.seq, row.proof, decision.discoveries!, [], null, row.fingerprint),
        )
      state = 'done'
    } catch (error) {
      if (valid())
        l.reportFailure({
          source: 'replay',
          session: row.s,
          seq: row.seq,
          started,
          stage,
          error,
          action: 'manual',
        })
    } finally {
      l.run(
        "UPDATE study_replay SET state=? WHERE s=? AND seq=? AND version=? AND state='running'",
        state,
        row.s,
        row.seq,
        row.version,
      )
    }
    return true
  }
  private async read(id: string, valid: () => boolean, signal: AbortSignal, started: number) {
    const { l } = this,
      study = l.study
    if (!l.belongs(id) || l.privateMode(id) || study.progress(id)?.retry > Date.now()) return
    const snapshot = await this.api.readSession!(id)
    if (!valid() || !l.belongs(id) || l.privateMode(id)) return
    const { session, events, inheritedEventCount } = snapshot
    if (session.id !== id || restricted(session) || inheritedEventCount || protectedData(session)) return
    if (events.length > 100000 || events.some((e, i) => e.seq !== i || typeof e.type !== 'string'))
      throw Error('history format')
    if (events.some(blocked)) {
      if (study.progress(id)) l.run('DELETE FROM learning_progress WHERE s=?', id)
      return
    }
    if (!events.some(user)) return
    study.register(id, events.length)
    const p = study.progress(id)
    if (!p || p.retry > Date.now()) return
    const turns = completed(events, l)
    const proof = (i: number, list = turns) =>
      sha(JSON.stringify([priorWindow(l, id, list, i) ?? null, list[i].events]))
    const ends = new Map(turns.map((t, i) => [t.end, i]))
    for (const row of l.rows(
      `SELECT DISTINCT u.upto,u.proof FROM usage_origin u JOIN lead_queue q USING(s,fingerprint)
      WHERE u.s=? AND q.state NOT IN('held','invalid','retired')
      UNION SELECT seq AS upto,proof FROM study_terms WHERE s=? UNION SELECT seq AS upto,proof FROM study_clues WHERE s=?
      UNION SELECT upto,proof FROM flow_sources WHERE s=?`,
      id,
      id,
      id,
      id,
    )) {
      const i = ends.get(row.upto)
      if (i === undefined || turns[i].skip || proof(i) !== row.proof) study.invalidate(id, row.upto)
    }
    const next = turns.findIndex((t) => t.end > p.cursor)
    if (next < 0) {
      if (p.state !== 'done') study.finish(id, p.cursor, p.cursor, undefined, 'unfinished', false)
      return
    }
    const t = turns[next],
      more = next + 1 < turns.length
    const handled = (end: number) =>
      l.get('SELECT reason FROM learning_handled WHERE s=? AND seq=?', id, end)?.reason
    t.skip ??= handled(t.end)
    if (more) this.wake(id)
    if (t.skip) {
      study.finish(id, p.cursor, t.end, undefined, t.skip, more)
      return
    }
    const previous = turns[next - 1]
    const input: Digest = digest(
      t.events,
      previous && !previous.skip && handled(previous.end) !== 'paused' ? previous.events : undefined,
    )
    const projected = projection(input)!
    const startAt = Math.max(0, next - 7)
    const windows = turns.slice(startAt, next + 1)
    const usable = windows.slice(windows.findLastIndex((t) => t.skip || handled(t.end) === 'paused') + 1)
    const captured = workflow(usable)
    const sources = captured
      ? usable
          .filter((t) => t.end >= captured.start)
          .map((t) => ({ upto: t.end, proof: proof(ends.get(t.end)!) }))
      : []
    if (captured) {
      const structure = shape(captured.flow)
      if (structure) {
        const sequence = {
          structure,
          observations: captured.flow.links.map((x) => x.result),
          status: captured.flow.steps.map((x) => x.status),
        }
        if (Buffer.byteLength(JSON.stringify(sequence)) <= 3600) input.sequence = sequence
      }
    }
    const known: { slot: string; term: string }[] = []
    for (const [word, slot] of projected.hidden) {
      if (!input.goal.includes(slot) || !termName.safeParse(word).success || projected.blocked.has(word))
        continue
      const candidates = l.rows(
        `SELECT body FROM qualified_cache WHERE library=? AND project='' AND edition='' AND subject=? AND json_extract(body,'$.kind') IN('definition','counterexample') LIMIT 2`,
        l.library,
        word.toLowerCase(),
      )
      if (candidates.length === 1) {
        const c = JSON.parse(candidates[0].body)
        if (
          c.kind === 'definition' &&
          !deniedName(c) &&
          !c.condition &&
          !c.related.length &&
          word === c.subject
        )
          known.push({ slot, term: c.subject })
      }
      if (known.length === 4) break
    }
    if (known.length) input.known = known
    const { observations } = positions(l, projected)
    if (observations.length) input.bindings = observations
    if (Buffer.byteLength(JSON.stringify(input)) > 8192) delete input.sequence
    while (Buffer.byteLength(JSON.stringify(input)) > 8192 && input.tools.length) input.tools.shift()
    if (Buffer.byteLength(JSON.stringify(input)) > 8192) throw Error('summary size')
    const digestBefore = proof(next)
    const now = Date.now(),
      lease = now + 105000
    if (
      !l.run(
        "UPDATE learning_progress SET state='reading',retry=?,updated=? WHERE s=? AND cursor=? AND retry<=?",
        lease,
        now,
        id,
        p.cursor,
        now,
      ).changes
    )
      return
    const current = () =>
      valid() && l.belongs(id) && !l.privateMode(id) && study.progress(id)?.retry === lease
    const context = { source: 'history' as const, session: id, seq: t.end, started, attempt: p.attempts + 1 }
    let stage: Stage = 'prepare'
    try {
      if (!study.reserve()) {
        const resume = l.get('SELECT min(at) t FROM learning_budget').t + 86400001
        l.run(
          "UPDATE learning_progress SET state='budget',reason='limit',retry=? WHERE s=? AND retry=?",
          resume,
          id,
          lease,
        )
        return
      }
      l.count('modelCalls')
      const request = AbortSignal.any([signal, AbortSignal.timeout(90000)])
      stage = 'model'
      const answer = await this.infer(input, request)
      request.throwIfAborted()
      if (!current()) return
      const attempted =
        answer &&
        typeof answer === 'object' &&
        'uses' in answer &&
        Array.isArray(answer.uses) &&
        answer.uses.length > 0
      const several = new Set(input.goal.filter((x) => /^T\d+$/.test(x))).size >= 2
      let r: ReturnType<typeof decide> | undefined
      stage = answer == null ? 'parse' : 'validate'
      let firstError: unknown
      try {
        r = decide(input, answer)
      } catch (e) {
        if (!attempted && !several) throw e
        firstError = e
      }
      // Spend at most one extra unit, on the same lease and deadline. Never
      // retry an abstention or promote malformed text into a declaration.
      const incompleteRole =
        attempted &&
        input.sequence &&
        captured &&
        !captured.flow.partial &&
        finalChecks(input.sequence.structure).length > 0 &&
        captured.flow.links.every((e) => e.result === 'same') &&
        captured.flow.steps.every((x) => x.status === 'returned') &&
        !!r?.discoveries?.checks.length
      if (
        !bareLookup(input) &&
        (attempted || (several && (!r || r.kind === 'method' || r.kind === 'hypothesis'))) &&
        !r?.patterns?.length &&
        (incompleteRole || (!r?.discoveries?.concepts.length && !r?.discoveries?.checks.length)) &&
        current() &&
        lease - Date.now() > 30000 &&
        Buffer.byteLength(JSON.stringify(input)) < 8100 &&
        study.reserve()
      ) {
        if (firstError) l.reportFailure({ ...context, stage, error: firstError, action: 'repair' })
        l.count('modelCalls')
        stage = 'model'
        try {
          const candidate = await this.infer({ ...input, retry: true }, request)
          request.throwIfAborted()
          if (!current()) return
          stage = candidate == null ? 'parse' : 'validate'
          const repair = decide(input, candidate)
          if (repair.patterns?.length) {
            // Never reassign first-pass citations to a different proposal.
            // The optional call recovers a role, not a second observation.
            r = incompleteRole && r?.discoveries ? { ...repair, discoveries: r.discoveries } : repair
          } else if (!r && repair.kind === 'none') r = repair
        } catch (e) {
          if (!r || request.aborted || !current()) throw e
          l.reportFailure({ ...context, stage, error: e, action: 'kept_prior' })
          // Preserve a previously screened summary if the optional structure call failed.
        }
      }
      if (!r) throw firstError ?? Error('invalid usage response')
      if (
        r.patterns?.length ||
        r.discoveries?.concepts.length ||
        r.discoveries?.checks.length ||
        r.discoveries?.clues?.length ||
        projected.snapshots.length ||
        captured
      ) {
        stage = 'recheck'
        const checked = await this.api.readSession!(id)
        if (!current()) return
        if (checked.events.length > 100000 || checked.events.some((e, i) => e.seq !== i))
          throw Error('history format')
        const list = completed(checked.events, l)
        if (
          checked.session.id !== id ||
          restricted(checked.session) ||
          protectedData(checked.session) ||
          checked.inheritedEventCount ||
          checked.events.some(blocked) ||
          !list[next] ||
          list[next].skip ||
          digestBefore !== proof(next, list) ||
          sources.some((x) => {
            const i = ends.get(x.upto)!
            return !list[i] || list[i].skip || proof(i, list) !== x.proof
          })
        ) {
          l.run("UPDATE learning_progress SET state='retry',retry=0 WHERE s=? AND retry=?", id, lease)
          return
        }
      }
      stage = 'write'
      study.finish(id, p.cursor, t.end, r, r.reason, more, t.events.at(-1)?.time, {
        input,
        proof: digestBefore,
        ...(captured ? { flow: captured.flow, sources } : {}),
      })
    } catch (e) {
      if (!current()) return
      const reason =
        e instanceof Error && e.message === 'No active model route'
          ? 'route'
          : stage === 'recheck'
            ? 'read'
            : stage === 'write'
              ? 'storage'
              : 'model'
      const retryAt = Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(p.attempts, 7))
      l.reportFailure({ ...context, stage, error: e, action: 'retry', retryAt })
      l.run(
        "UPDATE learning_progress SET state='retry',reason=?,attempts=attempts+1,retry=? WHERE s=? AND retry=?",
        reason,
        retryAt,
        id,
        lease,
      )
    } finally {
      l.run(
        "UPDATE learning_progress SET state='queued',retry=0 WHERE s=? AND state='reading' AND retry=?",
        id,
        lease,
      )
    }
  }
  async tick(idle: () => boolean) {
    const { api, l } = this
    if (!api?.readSession || !idle() || !l.autoExtract || l.value('private') === '1' || this.controller)
      return false
    const c = (this.controller = new AbortController())
    const library = l.library,
      epoch = l.get('SELECT max(id) id FROM extraction_pauses').id
    const valid = () =>
      !c.signal.aborted &&
      idle() &&
      l.autoExtract &&
      l.library === library &&
      l.value('private') !== '1' &&
      epoch === l.get('SELECT max(id) id FROM extraction_pauses').id
    let current: string | undefined
    const started = Date.now()
    try {
      if (api.listSessions && !this.pending.size && this.listAt <= Date.now()) {
        const sessions = await api.listSessions(c.signal)
        if (!valid()) return false
        for (const { header } of sessions)
          if (!restricted(header) && !protectedData(header)) this.wake(header.id)
        this.listAt = Date.now() + 900000
        l.set('historyScan', 'ready')
      }
      const due = l.get(
        'SELECT s FROM learning_progress WHERE s IN (' +
          pendingStudy +
          ') AND retry<=? ORDER BY updated LIMIT 1',
        Date.now(),
      )
      if (due) this.wake(due.s)
      current = this.pending.values().next().value
      if (current) {
        this.pending.delete(current)
        await this.read(current, valid, c.signal, started)
        if (!valid()) this.wake(current)
      } else if (valid() && (await this.replayOne(valid, c.signal))) return true
    } catch (error) {
      if (valid()) {
        const retryAt = Date.now() + 60000
        const p = current && l.study.progress(current)
        l.reportFailure({
          source: 'history',
          session: current,
          stage: !current
            ? 'list'
            : error instanceof Error && error.message === 'summary size'
              ? 'prepare'
              : 'read',
          started,
          error,
          ...(current && !p ? ({ action: 'next_scan' } as const) : ({ action: 'retry', retryAt } as const)),
        })
        l.set('historyScan', current ? 'read_error' : 'list_error')
        if (current) {
          if (p)
            l.run(
              "UPDATE learning_progress SET state='retry',retry=?,reason='read' WHERE s=? AND retry<=?",
              retryAt,
              current,
              Date.now(),
            )
        } else this.listAt = retryAt
      } else if (current) this.wake(current)
    } finally {
      this.controller = undefined
    }
    return this.pending.size > 0
  }
}
