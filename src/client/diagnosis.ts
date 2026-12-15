import type { Observation, Input, Extraction } from './observe.js'
import { methodSchema, fp } from '../shared/method.js'

// Only a reproducible difference in request acceptance. No business postcondition was observed.
export const diagnostic = methodSchema.parse({
  problem: 'config',
  preconditions: ['identity', 'compare'],
  steps: ['inspect', 'request'],
  branches: [{ when: 'different', then: 'pause' }],
  verify: 'compare',
  stop: 'unknown',
})
export const diagnosticInstruction =
  '仅评估同一只读查询的同目标单参数 A/B/A/B 对照。宿主错误和受理分别重复发生。受理并不证明业务正确、根因或修复。若证据充分，只输出 ' +
  JSON.stringify({ op: 'propose', evidence: [0, 1, 2, 3], method: diagnostic }) +
  '，否则输出 {"op":"none","evidence":[],"method":null}。'
export function diagnosis(rows: Observation[], fresh: number) {
  const list = rows.slice(-4)
  if (list.length !== 4 || list[3].source < fresh) return
  const [a, b, c, d] = list.map((r) => r.binding)
  if (
    !a?.object ||
    !b?.parameters ||
    !a.parameters ||
    !a.fields ||
    !b.fields ||
    a.parameters === b.parameters ||
    a.parameters !== c?.parameters ||
    b.parameters !== d?.parameters
  )
    return
  if (
    a.fields.length !== b.fields.length ||
    a.fields.filter((v, i) => v !== b.fields![i]).length !== 1 ||
    a.keys !== b.keys
  )
    return
  const samples = new Set<string>()
  for (const [i, row] of list.entries()) {
    const t = row.trace,
      v = row.binding
    if (
      !v ||
      v.object !== a.object ||
      v.family !== a.family ||
      t?.operation !== 'query' ||
      t.uncertain ||
      t.process !== 'absent' ||
      t.host !== (i % 2 ? 'ok' : 'error') ||
      t.target !== 'unverified' ||
      (i > 0 && (v.started ?? -1) <= list[i - 1].source)
    )
      return
    if (v.sample) {
      if (samples.has(v.sample)) return
      samples.add(v.sample)
    }
  }
  return list.map((r): Observation => ({
    ...r,
    topic: ['config'],
    binding: { ...r.binding!, subject: r.binding!.parameters },
    action: ['inspect', 'request'],
    result: ['paired'],
  }))
}
export function checkDiagnosis(input: Input, out: Extraction) {
  const seq = input.evidence
  if (
    out.op !== 'propose' ||
    !out.method ||
    fp(out.method) !== fp(diagnostic) ||
    input.previous ||
    seq.length !== 4 ||
    out.evidence.join(',') !== '0,1,2,3' ||
    !seq[0].trace?.subject ||
    !seq[1].trace?.subject ||
    seq[0].trace.subject === seq[1].trace.subject ||
    seq.some(
      (o, i) =>
        o.role !== 'tool' ||
        o.trace?.operation !== 'query' ||
        o.trace.host !== (i % 2 ? 'ok' : 'error') ||
        o.trace.uncertain ||
        o.trace.subject !== seq[i % 2].trace?.subject ||
        o.trace.family !== seq[0].trace?.family,
    )
  )
    throw Error('invalid request control')
}
