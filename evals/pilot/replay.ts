import { Personal } from '../../src/client/local.js'
import { validated, type Event, type Extract, type Observation } from '../../src/client/observe.js'
import { fp, type Method, type Problem } from '../../src/shared/method.js'
import { completed, human } from './collect.js'
import { challenge, leads } from './diagnosis.js'

export type Layer = 'recovery' | 'diagnosis' | 'toolStatus'
export const layer = (m: Method): Layer =>
  m.recovery ? 'recovery' : m.problem === 'toolStatus' ? 'toolStatus' : 'diagnosis'
export type Window = {
  topic: Problem
  layer: Layer
  turn: number
  sources: number[]
  state: 'filtered' | 'unavailable' | 'invalid' | 'error' | 'none' | 'withdraw' | 'support' | 'emitted'
  refs?: number[]
  method?: Method
  probes?: ReturnType<typeof challenge>
}
export class Unavailable extends Error {}
export class BadReply extends Error {}
export type Trace = {
  users: number
  finished: number
  interrupted: number
  calls: number
  paired: number
  retained: number
  passed: number
  failed: number
  applied: number
  unverified: number
  unmatched: number
  operations: Record<string, number>
  blockedTurns: number
  deferred: number
  discarded: number[]
  kept: number[]
  windows: Window[]
  leads: ReturnType<typeof leads>
}
const none = { op: 'none', method: null, evidence: [] }
// Every run uses a new in-memory store. No synchronization, tools or chat execution.
export async function replay(events: Event[], extract?: Extract): Promise<Trace> {
  const db = new Personal(':memory:')
  const result: Trace = {
    users: 0,
    finished: 0,
    interrupted: 0,
    calls: 0,
    paired: 0,
    retained: 0,
    passed: 0,
    failed: 0,
    applied: 0,
    unverified: 0,
    unmatched: 0,
    operations: {},
    blockedTurns: 0,
    deferred: 0,
    discarded: [],
    kept: [],
    windows: [],
    leads: leads(events),
  }
  const session = 'isolated'
  let turn = 0
  try {
    let eligibleSources: number[] = []
    for (const e of events) {
      if (human(e)) result.users++
      if (human(e) || (e.type === 'tool/result' && e.surfaceOp?.op !== 'replace')) eligibleSources.push(e.seq)
      if (e.type === 'tool/call') result.calls++
      if (e.type !== 'turn/end') {
        db.ingest(session, e)
        if (db.privateMode(session)) throw Error('private batch')
        continue
      }
      turn++
      if (completed(e)) result.finished++
      else result.interrupted++
      const pending = JSON.parse(db.get('SELECT pending FROM sessions WHERE s=?', session)?.pending ?? '{}')
      const paired: Observation[] = (pending.observations ?? []).filter((o: Observation) => o.role === 'tool')
      result.paired += paired.length
      result.unmatched += Object.keys(pending.calls ?? {}).length
      const blocked =
        !completed(e) || pending.ambiguous || pending.marker || Object.keys(pending.calls ?? {}).length
      if (blocked) {
        result.blockedTurns++
        result.discarded.push(...eligibleSources)
      }
      eligibleSources = []
      db.ingest(session, e)
      for (const o of paired) {
        if (!db.get("SELECT 1 FROM evidence WHERE topic='@tools' AND seq=?", o.source)) continue
        result.retained++
        result.kept.push(o.source)
        const op = o.trace?.operation ?? 'unknown'
        result.operations[op] = (result.operations[op] ?? 0) + 1
        if (o.trace?.target === 'passed') result.passed++
        else if (o.trace?.target === 'failed') result.failed++
        else result.unverified++
        if (o.result.includes('applied')) result.applied++
      }
      // drain processes up to eight jobs. A failed request is not retried to improve its score.
      while (db.get('SELECT 1 FROM issues WHERE upto>done AND attempts=0')) {
        let current: Window | undefined
        await db.drain(
          async (input, route, signal) => {
            const w = current!
            if (!extract) return none
            let answer
            try {
              answer = await extract(input, route, signal)
            } catch (err) {
              if (err instanceof Unavailable) return none
              w.state = err instanceof BadReply || err instanceof SyntaxError ? 'invalid' : 'error'
              throw err
            }
            w.state = 'invalid'
            const checked = validated(input, answer)
            w.refs = checked.evidence.map((i) => w.sources[i])
            if (checked.method) {
              w.method = checked.method
              w.probes = challenge(input, checked)
              w.state = 'emitted'
            } else if (checked.op === 'none' || checked.op === 'support' || checked.op === 'withdraw')
              w.state = checked.op
            return checked
          },
          (topic, sources, selected, repair) => {
            current = {
              topic,
              turn,
              sources,
              layer: repair ? 'recovery' : topic === 'toolStatus' ? 'toolStatus' : 'diagnosis',
              state: selected ? 'unavailable' : 'filtered',
            }
            result.windows.push(current)
          },
        )
        if (!current) throw Error('drain stalled')
        // Time cannot make a delayed retry into a new observation in a frozen run.
        db.run('UPDATE issues SET retry=? WHERE attempts>0', Number.MAX_SAFE_INTEGER)
      }
    }
    result.deferred = db.get('SELECT count(*) AS n FROM issues WHERE upto>done').n
    return result
  } finally {
    db.close()
  }
}

export function counts(runs: Trace[]) {
  const stats = {
    sessions: runs.length,
    users: 0,
    finished: 0,
    interrupted: 0,
    calls: 0,
    paired: 0,
    retained: 0,
    passed: 0,
    failed: 0,
    applied: 0,
    unverified: 0,
    unmatched: 0,
    blockedTurns: 0,
    deferred: 0,
  }
  const operations: Record<string, number> = {}
  const windows: Record<string, number> = {}
  const unique = new Set<string>()
  for (const run of runs) {
    for (const k of Object.keys(stats) as (keyof typeof stats)[]) if (k !== 'sessions') stats[k] += run[k]
    for (const [op, n] of Object.entries(run.operations)) operations[op] = (operations[op] ?? 0) + n
    for (const w of run.windows) {
      const k = w.layer + '.' + w.state
      windows[k] = (windows[k] ?? 0) + 1
      if (w.method) unique.add(fp(w.method))
    }
  }
  const probes = runs.flatMap((r) => r.windows.flatMap((w) => w.probes ?? []))
  const changes = runs.flatMap((r) => r.leads.changes)
  return {
    ...stats,
    operations,
    windows,
    uniqueMethods: unique.size,
    reviewLeads: {
      hostErrors: runs.reduce((n, r) => n + r.leads.errorCount, 0),
      inputCues: runs.reduce((n, r) => n + r.leads.inputCues, 0),
      transitions: changes.length,
      changedArguments: changes.filter((x) => x.differentArgs).length,
      overlap: changes.filter((x) => x.overlap).length,
      laterErrors: changes.filter((x) => x.laterError).length,
      sessionToolPairs: runs.reduce((n, r) => n + r.leads.families, 0),
    },
    counterfactuals: { tried: probes.length, rejected: probes.filter((p) => p.rejected).length },
  }
}
