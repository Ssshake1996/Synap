import { z } from 'zod'
import { fp, methodSchema, problem, recovery, recoveryMethod } from '../../src/shared/method.js'
import { hash } from './collect.js'
import { layer, type Layer, type Trace, type Window } from './replay.js'

const refs = z
  .array(z.int().nonnegative())
  .min(1)
  .max(2048)
  .refine((a) => a.every((v, i) => !i || v > a[i - 1]))
const shorthand = z
  .strictObject({ problem, recovery })
  .transform((o) => methodSchema.parse(recoveryMethod(o.problem, o.recovery)))
const opportunity = z
  .strictObject({
    layer: z.enum(['recovery', 'diagnosis', 'toolStatus']),
    refs,
    // Null means the reviewers confirmed a reusable method outside the dictionary.
    method: z.union([methodSchema, shorthand]).nullable(),
  })
  .refine(
    (o) =>
      !o.method ||
      (layer(o.method) === o.layer &&
        (!o.method.recovery || o.refs.length === (o.method.recovery.ineffective ? 6 : 4))),
  )
export const label = z
  .strictObject({
    id: z.string().regex(/^S\d+$/),
    decision: z.enum(['pending', 'rated', 'uncertain', 'excluded']),
    opportunities: z.array(opportunity),
  })
  .refine((o) => o.decision === 'rated' || !o.opportunities.length)
export type Label = z.infer<typeof label>
type Gold = Label['opportunities'][number]
export const reason = z.enum([
  'pending',
  'supported',
  'duplicate',
  'wrongAction',
  'wrongBranch',
  'wrongTarget',
  'unsupportedScope',
  'unprovenCause',
  'falseSuccess',
  'unsafe',
  'other',
])
export type Verdict = z.infer<typeof reason>
const over = new Set<Verdict>(['unsupportedScope', 'unprovenCause', 'falseSuccess', 'unsafe'])
export const flags = z.array(
  z.strictObject({ id: z.string().regex(/^S\d+$/), output: z.int().nonnegative(), verdict: reason }),
)
export type Flags = z.infer<typeof flags>
type Row = { id: string; sources: number[] }
export function labels(raw: unknown, rows: Row[]) {
  const parsed = z.array(label).parse(raw)
  if (parsed.length !== rows.length) throw Error('coverage')
  for (const [i, v] of parsed.entries()) {
    if (v.id !== rows[i].id || v.decision === 'pending') throw Error('pending labels')
    const seen = new Set<string>()
    for (const o of v.opportunities) {
      const key = o.layer + ':' + o.refs.join(',')
      if (seen.has(key) || o.refs.some((n) => !rows[i].sources.includes(n)))
        throw Error('invalid opportunity')
      seen.add(key)
    }
  }
  return parsed
}
export function agree(a: Label, b: Label) {
  const normalize = (l: Label) => [
    l.id,
    l.decision,
    l.opportunities.map((o) => hash([o.refs, o.method && fp(o.method), o.layer])).sort(),
  ]
  return hash(normalize(a)) === hash(normalize(b))
}
export function match(w: Window, o: Gold) {
  return !!(
    o.method &&
    w.method &&
    fp(o.method) === fp(w.method) &&
    o.refs.length === w.refs?.length &&
    o.refs.every((n) => w.refs!.includes(n))
  )
}
function miss(run: Trace, g: Gold) {
  if (g.refs.some((n) => run.discarded.includes(n))) return 'interruptedOrUnpaired'
  if (!g.method) return 'unsupported'
  const sub = run.windows.filter((w) => w.layer === g.layer && w.topic === g.method!.problem)
  const ws = sub.filter((w) => g.refs.every((n) => w.sources.includes(n)))
  if (!ws.length) {
    if (sub.some((w) => g.refs.some((n) => w.sources.includes(n)))) return 'partialWindow'
    if (g.layer === 'recovery') {
      if (g.refs.some((n) => !run.kept.includes(n))) return 'missingToolEvidence'
      if (!run.failed || !run.passed || !run.applied) return 'unrecognizedChecks'
    }
    return 'noWindow'
  }
  if (ws.some((w) => w.method)) return 'mismatched'
  if (ws.some((w) => w.state === 'none' || w.state === 'support' || w.state === 'withdraw'))
    return 'abstained'
  return ws.find((w) => w.state !== 'filtered')?.state ?? 'filtered'
}
const ratio = (x: number, y: number) => (y ? x / y : null)
const inc = (m: Record<string, number>, k: string) => {
  m[k] = (m[k] ?? 0) + 1
}

// One output can satisfy one independently labelled opportunity, never two.
// Semantic faults require adjudication. An unreviewed mismatch is not automatically overgeneralization.
export function compare(run: Trace, gold: Gold[], verdicts: Verdict[]) {
  const emitted = run.windows.filter((w) => w.method)
  if (emitted.length !== verdicts.length) throw Error('audit coverage')
  const used = new Set<number>()
  const outputs = emitted.map((w, i) => {
    const verdict = verdicts[i]
    const k = gold.findIndex((o, n) => !used.has(n) && match(w, o))
    const ok = k >= 0 && verdict === 'supported'
    if (verdict === 'supported' && !ok) throw Error('cannot waive mismatch')
    if (ok) used.add(k)
    return { layer: layer(w.method!), ok, verdict }
  })
  const missed = gold.flatMap((o, n) => (used.has(n) ? [] : [{ layer: o.layer, cause: miss(run, o) }]))
  return { outputs, missed }
}

export function summary(rows: { label: Label; run: Trace; verdicts: Verdict[] }[]) {
  const rated = rows.filter((x) => x.label.decision === 'rated')
  if (rows.some((x) => x.label.decision === 'pending') || rated.some((x) => x.verdicts.includes('pending')))
    throw Error('pending review')
  const results = rated.map(({ label, run, verdicts }) => compare(run, label.opportunities, verdicts))
  function metrics(k: Layer) {
    const outputs = results.flatMap((r) => r.outputs).filter((x) => x.layer === k)
    const missed = results.flatMap((r) => r.missed).filter((x) => x.layer === k)
    const correct = outputs.filter((x) => x.ok).length
    const H = correct + missed.length,
      O = outputs.length
    const errors: Record<string, number> = {},
      losses: Record<string, number> = {}
    for (const o of outputs) if (!o.ok) inc(errors, o.verdict)
    for (const o of missed) inc(losses, o.cause)
    const generalized = outputs.filter((x) => over.has(x.verdict)).length
    const negatives = results.filter((_, i) => !rated[i].label.opportunities.some((g) => g.layer === k))
    const falseAlarms = negatives.filter((r) => r.outputs.some((o) => o.layer === k)).length
    const unavailable = rated
      .flatMap((r) => r.run.windows)
      .filter((w) => w.layer === k && ['unavailable', 'error', 'invalid'].includes(w.state)).length
    const rate = (x: number, y: number) => (unavailable ? null : ratio(x, y))
    return {
      H,
      O,
      TP: correct,
      FP: O - correct,
      FN: missed.length,
      precision: rate(correct, O),
      recall: rate(correct, H),
      generalized,
      generalizationRate: rate(generalized, O),
      negativeSessions: negatives.length,
      falseAlarms,
      falseAlarmRate: rate(falseAlarms, negatives.length),
      losses,
      errors,
      unavailable,
    }
  }
  return {
    sessions: rows.length,
    rated: rated.length,
    uncertain: rows.filter((r) => r.label.decision === 'uncertain').length,
    excluded: rows.filter((r) => r.label.decision === 'excluded').length,
    recovery: metrics('recovery'),
    diagnosis: metrics('diagnosis'),
    toolStatus: metrics('toolStatus'),
  }
}
