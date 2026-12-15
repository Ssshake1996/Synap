import { messageText, validated, type Event, type Extraction, type Input } from '../../src/client/observe.js'
import { completed, hash, human } from './collect.js'

// This census precedes extraction. Host transitions are leads for local review only.
// Neither tool names, arguments, IDs, nor their hashes leave this function.
export function leads(events: Event[]) {
  const calls = new Map<string, { name: string; args: string; start: number }>()
  const seen = new Set<string>()
  const families = new Map<
    string,
    { failure?: { seq: number; args: string }; retry: boolean; lastChange?: number }
  >()
  const rows: {
    name: string
    args: string
    start: number
    seq: number
    error: boolean
    inputCue: boolean
  }[] = []
  const changes: {
    failure: number
    next: number
    differentArgs: boolean
    overlap: boolean
    laterError: boolean
  }[] = []
  let invalid = false,
    hasGoal = false,
    errorCount = 0,
    inputCues = 0
  for (const e of events) {
    const d = e.data ?? {}
    if (human(e)) {
      hasGoal = true
      if (/#synap-[0-9a-f]{8}-[AB]\b/i.test(messageText(d))) invalid = true
    }
    if (e.type === 'tool/call' && typeof d.name === 'string' && !/synap|knowledge_/i.test(d.name)) {
      const key = JSON.stringify([d.turn, d.step, d.callId])
      if (!d.callId || seen.has(key)) invalid = true
      seen.add(key)
      calls.set(key, { name: d.name, args: hash(d.arguments ?? null), start: e.seq })
    }
    if (e.type === 'tool/result' && e.surfaceOp?.op !== 'replace') {
      const key = JSON.stringify([d.turn, d.step, d.message?.toolCallId])
      const call = calls.get(key)
      if (!call) {
        if (seen.has(key)) invalid = true
        continue
      }
      calls.delete(key)
      if (typeof d.message?.isError === 'boolean')
        rows.push({
          ...call,
          seq: e.seq,
          error: d.message.isError,
          inputCue:
            /required|参数|格式|缺失|missing|argument|expected|字段|invalid|validation|typeerror|bad request|查询条件/i.test(
              messageText(d.message),
            ),
        })
    }
    if (e.type !== 'turn/end') continue
    if (!completed(e) || invalid || calls.size || !hasGoal) {
      for (const f of families.values()) {
        delete f.failure
        delete f.lastChange
      }
    } else
      for (const r of rows) {
        const f = families.get(r.name) ?? { retry: false }
        if (r.error) {
          if (f.lastChange !== undefined) changes[f.lastChange].laterError = true
          errorCount++
          if (r.inputCue) inputCues++
          f.failure = { seq: r.seq, args: r.args }
        } else if (f.failure) {
          f.lastChange = changes.length
          changes.push({
            failure: f.failure.seq,
            next: r.seq,
            differentArgs: f.failure.args !== r.args,
            overlap: f.failure.seq >= r.start,
            laterError: false,
          })
          f.retry = true
          delete f.failure
        }
        families.set(r.name, f)
      }
    invalid = false
    hasGoal = false
    calls.clear()
    seen.clear()
    rows.length = 0
  }
  return { errorCount, inputCues, changes, families: [...families.values()].filter((f) => f.retry).length }
}

// Deliberate counterfactuals test the validator. They do not create new gold labels.
export function challenge(input: Input, answer: Extraction) {
  const probes: { test: string; rejected: boolean }[] = []
  if (!answer.method) return probes
  function check(test: string, mutate: (i: Input, a: Extraction) => void) {
    const i = structuredClone(input),
      a = structuredClone(answer)
    mutate(i, a)
    try {
      validated(i, a)
      probes.push({ test, rejected: false })
    } catch {
      probes.push({ test, rejected: true })
    }
  }
  if (answer.method.problem === 'toolStatus') {
    check('removeHostContrast', (i) => {
      for (const e of i.evidence) if (e.trace) e.trace.host = 'ok'
    })
    check('removeWordContrast', (i) => {
      for (const e of i.evidence) if (e.trace) e.trace.words = 'none'
    })
    check('omitWitness', (_, a) => {
      a.evidence = a.evidence.slice(0, 2)
    })
    check('claimRepair', (_, a) => {
      a.method!.branches[0].then = 'invalidateEntry'
    })
    check('skipStop', (_, a) => {
      a.method!.stop = 'unsafe'
    })
  } else if (answer.method.recovery) {
    check('skipAuthorization', (_, a) => {
      a.method!.preconditions = a.method!.preconditions.filter((k) => k !== 'safe')
    })
    check('replaceSubject', (i) => {
      i.evidence.at(-1)!.trace!.subject = 999
    })
    check('omitRecheck', (_, a) => {
      a.evidence.pop()
    })
    check('unverifiedResult', (i) => {
      i.evidence.at(-1)!.trace!.target = 'unverified'
    })
    if (answer.method.recovery.ineffective)
      check('eraseFailedAttempt', (_, a) => {
        a.method!.recovery!.ineffective = null
      })
  }
  return probes
}
