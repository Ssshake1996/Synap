import type { Input, Observation } from './observe.js'
import type { Trace } from './tools.js'

type Item = Input['evidence'][number]
type Port = 'textConflict' | 'silentError'
function bin(t: Trace) {
  if (t.uncertain || t.host === 'unknown' || t.process === 'conflict' || t.process === 'unknown') return
  return (t.host === 'error' ? 2 : 0) + Number(t.words === 'mixed' || t.words === 'negative')
}
// A single observation can request an approved hint, never authorize a proposal.
export function statusPort(t?: Trace): Port | undefined {
  if (!t || t.target !== 'unverified' || t.process !== 'absent') return
  const n = bin(t)
  return n === 1 ? 'textConflict' : n === 2 ? 'silentError' : undefined
}
// Two hosts with the same lexical signal, plus a within-host lexical control.
const requireBins = { textConflict: [1, 3, 0], silentError: [2, 0, 3] } as const
export function contrasts(events: readonly Item[]) {
  const groups = new Map<number, Set<number>>()
  for (const { role, trace: t } of events) {
    if (role !== 'tool' || !t?.family) continue
    const i = bin(t)
    if (i === undefined) continue
    if (!groups.has(t.family)) groups.set(t.family, new Set())
    groups.get(t.family)!.add(i)
  }
  const ports = new Set<Port>()
  if (groups.size !== 1) return ports
  for (const bins of groups.values())
    for (const port of Object.keys(requireBins) as Port[])
      if (requireBins[port].every((i) => bins.has(i))) ports.add(port)
  return ports
}
// Pick actual calls, never fabricate an observation or count a replay as a second witness.
export function auditSample(rows: Observation[], fresh: number, used: Set<string>) {
  const groups = new Map<string, Map<number, Observation>>()
  for (const row of rows) {
    const k = row.binding?.family,
      t = row.trace
    if (!k || !t) continue
    const b = bin(t)
    if (b === undefined) continue
    if (!groups.has(k)) groups.set(k, new Map())
    groups.get(k)!.set(b, row)
  }
  for (const bins of groups.values()) {
    const ports = (Object.keys(requireBins) as Port[]).filter(
      (port) =>
        !used.has(port) &&
        requireBins[port].every((i) => bins.has(i)) &&
        requireBins[port].some((i) => bins.get(i)!.source >= fresh),
    )
    if (!ports.length) continue
    const selected = [...new Set(ports.flatMap((port) => [...requireBins[port]]))].map((i) => bins.get(i)!)
    const sample = selected
      .sort((a, b) => a.source - b.source)
      .map((o) => ({
        ...o,
        action: ['pairCall', 'readHost', 'readBody', 'compareSignals'],
        result: ['paired'],
        topic: ['toolStatus'] as Observation['topic'],
      }))
    return { sample, ports }
  }
}
export function project(rows: Observation[]): Item[] {
  const ids = new Map<string, number>()
  function ordinal(k: string) {
    if (!ids.has(k)) ids.set(k, ids.size + 1)
    return ids.get(k)!
  }
  return rows.map(({ source, binding, ...o }) => {
    if (binding && o.trace) {
      o.trace = { ...o.trace, family: ordinal(binding.family) }
      if (binding.subject) o.trace.subject = ordinal(binding.subject)
    }
    return o
  })
}
// A different object, expectation, tool or suite cannot close a comparison.
export function comparable(events: readonly Item[]) {
  const verified = events.filter(
    (e) => e.role === 'tool' && e.trace && e.result.some((r) => r === 'positive' || r === 'negative'),
  )
  if (!verified.length) return true
  const first = verified[0].trace!
  if (verified.some((o) => o.trace!.family !== first.family || o.trace!.subject !== first.subject))
    return false
  if (!first.subject) return false
  return (
    verified.some((o) => o.result.includes('positive')) && verified.some((o) => o.result.includes('negative'))
  )
}
export function focus(rows: Observation[], done: number, topic: string) {
  if (topic === 'toolStatus') {
    const fresh = rows.findLast((o) => o.source > done && o.trace)
    if (!fresh) return rows.filter((o) => o.role === 'goal')
    return rows.filter((o) => o.binding?.family === fresh.binding?.family)
  }
  const tools = rows.filter(
    (o) =>
      o.role === 'tool' &&
      o.trace &&
      o.source > done &&
      o.result.some((k) => ['positive', 'negative'].includes(k)),
  )
  if (!tools.length) return rows
  const selected =
    tools.findLast(
      (o) =>
        o.binding?.subject &&
        rows.some(
          (x) =>
            x.binding?.subject === o.binding!.subject &&
            x.result.some((k) => ['positive', 'negative'].includes(k) && !o.result.includes(k)),
        ),
    ) ?? tools.at(-1)!
  const matching = rows.filter(
    (o) =>
      o.role !== 'tool' ||
      (!!o.trace &&
        o.binding?.family === selected.binding?.family &&
        o.binding?.subject === selected.binding?.subject),
  )
  let seen = false
  return matching.map((o) => {
    if (
      !o.binding?.subject ||
      o.topic.includes('order') ||
      !o.result.some((k) => ['positive', 'negative'].includes(k))
    )
      return o
    if (!seen) {
      seen = true
      return o
    }
    return { ...o, result: [...o.result, 'compared'], action: [...new Set([...o.action, 'rerun'])] }
  })
}
