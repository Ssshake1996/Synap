import { z } from 'zod'
import { dimensions, patternSchema, terms, type SymbolId } from '../shared/learning.js'
import { comparisonMethod, methodSchema, sha } from '../shared/method.js'
import type { Observation, Input } from './observe.js'

// Parse the complete syntax of a small set of operations. No comments, chaining,
// quoted prose, interpolation, mixed dialects or arbitrary SQL are accepted.
export function operation(name: string, args: Record<string, unknown>): SymbolId | undefined {
  if (
    ['postgres', 'postgresql', 'pg_query', 'psql', 'sql'].includes(name) &&
    (name !== 'sql' || args.dialect === 'postgresql') &&
    (!args.dialect || args.dialect === 'postgresql')
  ) {
    if (typeof args.sql !== 'string' || args.query !== undefined) return
    const s = args.sql.trim().replace(/;$/, '').replace(/\s+/g, ' ').toLowerCase()
    if (/^show [a-z_][a-z0-9_.]*$/.test(s)) return 'pgShow'
    if (/^select (?:setting, ?)?pending_restart from pg_settings where name ?= ?'[a-z_][a-z0-9_.]*'$/.test(s))
      return 'pgPending'
    if (s === 'select pg_reload_conf()') return 'pgReload'
  }
  if (['exec_command', 'shell', 'bash', 'terminal', 'run_command'].includes(name)) {
    if (args.command !== undefined && args.cmd !== undefined) return
    const cmd = args.command ?? args.cmd
    if (typeof cmd !== 'string') return
    const s = cmd.trim()
    if (s === 'nginx -t') return 'nginxCheck'
    if (s === 'nginx -s reload') return 'nginxReload'
    if (/^systemctl status [a-zA-Z0-9][a-zA-Z0-9._@-]*$/.test(s)) return 'unitStatus'
    if (/^systemctl restart [a-zA-Z0-9][a-zA-Z0-9._@-]*$/.test(s)) return 'unitRestart'
  }
}
const key = z
  .string()
  .min(1)
  .max(256)
  .refine((v) => v.trim() === v)
const request = dimensions.extend({
  protocol: z.literal('synap.paired/1'),
  target: key,
  fixture: key,
  criterion: key,
  arm: z.enum(['A', 'B']),
})
const response = request.extend({
  sampleId: key,
  independent: z.literal(true),
  reset: z.literal(true),
  controlled: z.literal(true),
  actual: z.union([z.number().finite(), z.boolean(), key]),
})
export type Reading = {
  value: string | number | boolean
  arm: 'A' | 'B'
  dimensions: z.infer<typeof dimensions>
}
export function probe(raw: unknown) {
  const r = request.safeParse(raw)
  if (!r.success) return
  const { arm, ...fixed } = r.data
  const dim = dimensions.parse(
    Object.fromEntries(Object.entries(fixed).filter(([k]) => Object.hasOwn(dimensions.shape, k))),
  )
  return { arm, subject: sha(JSON.stringify(fixed)), dim }
}
export function reading(expected: ReturnType<typeof probe>, body: unknown, meta: unknown) {
  if (!expected || (meta && Object.keys(meta).length > 0)) return
  const checked = response.safeParse(body)
  if (!checked.success) return
  const { sampleId, actual, reset, controlled, independent, ...req } = checked.data
  const r = probe(req)
  if (!r || r.subject !== expected.subject || r.arm !== expected.arm) return
  if (
    req.unit === 'boolean'
      ? typeof actual !== 'boolean'
      : req.unit === 'scalar'
        ? typeof actual === 'boolean'
        : typeof actual !== 'number' || (req.unit !== 'ms' && !Number.isSafeInteger(actual)) || actual < 0
  )
    return
  return { sample: sha(sampleId), reading: { arm: r.arm, dimensions: r.dim, value: actual } }
}
export function windows(history: Observation[], fresh: number) {
  const groups = new Map<string, Observation[]>()
  for (const o of history) {
    const b = o.binding
    // An intervening mutation, unknown operation or malformed sample breaks isolation.
    if (!b?.reading || !b.subject || !b.sample || !o.trace || o.trace.uncertain) {
      if (!['query', 'reference'].includes(o.trace?.operation ?? '') || b?.probe) groups.clear()
      continue
    }
    const k = sha(JSON.stringify([b.family, b.subject]))
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k)!.push(o)
  }
  const out = new Map<string, Observation[] | null>()
  for (const [k, rows] of groups) {
    if (rows.at(-1)!.source < fresh || rows.length < 4) continue
    const last = rows.slice(-4)
    const refs = last.map((o) => o.binding!)
    const values = refs.map((b) => b.reading!)
    if (
      values.map((v) => v.arm).join('') !== 'ABAB' ||
      refs.some(
        (b, i) =>
          b.started === undefined ||
          b.started >= last[i].source ||
          (i > 0 && b.started <= last[i - 1].source),
      ) ||
      new Set(values.map((v) => typeof v.value)).size !== 1 ||
      new Set(refs.map((b) => b.sample)).size !== 4 ||
      refs.some((b) => history.some((o) => o.binding !== b && o.binding?.sample === b.sample))
    )
      continue
    // Compare both independent pairs. No raw sample or local digest survives projection.
    const directions = [0, 2].map((i) => {
      const a = values[i].value,
        b = values[i + 1].value
      if (a === b || typeof a !== typeof b) return
      return typeof a === 'number' && typeof b === 'number' && values[i].dimensions.unit !== 'scalar'
        ? b < a
          ? 'lower'
          : 'higher'
        : 'different'
    })
    const topic = '@comparison:open:' + k
    if (!directions[0] || directions[0] !== directions[1]) {
      out.set(topic, directions[0] === directions[1] ? [] : null)
      continue
    }
    const p = patternSchema.safeParse({ ...values[0].dimensions, direction: directions[0] })
    if (!p.success) continue
    out.set(
      topic,
      last.map((o, i) => ({
        ...o,
        role: 'tool',
        action: [i % 2 ? 'change' : 'baseline', 'inspect'],
        topic: ['open'],
        comparison: { ...p.data, arm: values[i].arm },
        result: [i % 2 ? 'different' : 'baseline'],
      })),
    )
  }
  return out
}
export const comparisonInstruction =
  '评估一次独立对照。确认固定对象、测量和单位，两组 ABAB，方向一致。只提炼观测边界，不能推出因果、最优或授权。允许新问题族。返回 JSON {"pattern":{...},"evidence":[0,1,2,3]}。pattern 复制 comparison 中所有字段但移除 arm。缺证据返回 {"pattern":null,"evidence":[]}。'
export function comparisonAnswer(input: Input, raw: unknown) {
  const r = z.strictObject({ pattern: patternSchema.nullable(), evidence: z.array(z.int()) }).parse(raw)
  if (!r.pattern && !r.evidence.length) return { op: 'none', method: null, evidence: [] }
  if (
    !r.pattern ||
    r.evidence.join() !== '0,1,2,3' ||
    input.evidence.length !== 4 ||
    input.evidence.some(
      (o, i) =>
        !o.comparison ||
        o.comparison.arm !== 'ABAB'[i] ||
        o.role !== 'tool' ||
        o.trace?.host !== 'ok' ||
        !o.trace.subject ||
        !o.trace.family ||
        o.trace.uncertain ||
        o.trace.subject !== input.evidence[0].trace?.subject ||
        o.trace.family !== input.evidence[0].trace?.family ||
        terms(o.comparison)
          .filter((t) => !t.startsWith('facet.arm.'))
          .join() !== terms(r.pattern!).join(),
    )
  )
    throw Error('inconsistent comparison')
  return {
    op: input.previous ? 'revise' : 'propose',
    method: methodSchema.parse(comparisonMethod(r.pattern)),
    evidence: r.evidence,
  }
}
