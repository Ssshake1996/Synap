import { z } from 'zod'

// This contract has no free text. Slots refer to positions within one
// procedure, never to names, hashes, values or keys in the local ledger.
export const effect = z.enum(['read', 'create', 'change', 'remove', 'test', 'run', 'batch'])
const slot = z.int().min(1).max(256)
const ports = z
  .array(slot)
  .max(12)
  .refine((v) => new Set(v).size === v.length)
const stage = z.strictObject({ op: effect, fn: slot, inputs: ports, outputs: ports })
const join = z.strictObject({
  from: slot,
  to: slot,
  source: slot,
  target: slot,
  kind: z.enum(['feed', 'compare', 'echo', 'repeat']),
})
export const procedureShape = z
  .strictObject({
    steps: z.array(stage).min(2).max(24),
    links: z.array(join).max(64),
  })
  .refine(({ steps, links }) => {
    const ids = new Set<string>()
    return links.every((e) => {
      const a = steps[e.from - 1],
        b = steps[e.to - 1]
      const k = [e.from, e.to, e.kind, e.source, e.target].join('/')
      if (!a || !b || e.from >= e.to || ids.has(k)) return false
      ids.add(k)
      return (
        (e.kind === 'repeat' || e.kind === 'echo' ? a.inputs : a.outputs).includes(e.source) &&
        (e.kind === 'feed' || e.kind === 'repeat' ? b.inputs : b.outputs).includes(e.target)
      )
    })
  })
export type ProcedureShape = z.infer<typeof procedureShape>
export type Effect = z.infer<typeof effect>

// This is a request for a fresh comparison, never a successful outcome.
// An intermediate echo or an input repeated by the last call cannot close it.
export function finalChecks(flow: Pick<ProcedureShape, 'steps' | 'links'>) {
  return flow.links.flatMap((e, i) =>
    e.to === flow.steps.length && e.kind === 'compare' && e.source === e.target ? [i + 1] : [],
  )
}
const checkpoint = z.strictObject({
  checks: z.array(slot).min(1).max(12),
  different: z.literal('stop'),
  missing: z.literal('request_observation'),
  same: z.literal('verify_independently'),
})
export const sharedProcedure = z
  .strictObject({ ...procedureShape.shape, gate: checkpoint })
  .refine(
    ({ steps, links, gate }) =>
      procedureShape.safeParse({ steps, links }).success &&
      steps.every((s) => s.op !== 'batch') &&
      links.every((e) => e.source === e.target) &&
      JSON.stringify(finalChecks({ steps, links })) === JSON.stringify(gate.checks),
  )
export function forSharing(flow: ProcedureShape) {
  const parsed = sharedProcedure.safeParse({
    ...flow,
    gate: {
      checks: finalChecks(flow),
      different: 'stop',
      missing: 'request_observation',
      same: 'verify_independently',
    },
  })
  return parsed.success ? parsed.data : undefined
}
