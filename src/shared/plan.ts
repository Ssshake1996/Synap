import { facet, terms, conceptRef } from './learning.js'
import { z } from 'zod'
import {
  actions,
  observations,
  problem,
  published,
  conditions,
  type Published,
  type Method,
} from './method.js'
const pick = <T extends Record<string, string>>(d: T) =>
  z.enum(Object.keys(d) as [keyof T & string, ...(keyof T & string)[]])
export const branch = pick(observations)
const end = z.strictObject({ id: z.uuid(), revision: z.int().positive() })
// Pin the prior prefix. A branch observed at B must never be applied to a replacement B.
export const continuation = z.strictObject({ root: end, via: end, at: end, when: branch })
export const requestGoal = z
  .strictObject({
    follow: continuation.optional(),
    problem: problem.default('open'),
    facets: facet.optional(),
    when: branch.optional(),
    actions: z.array(pick(actions)).max(8).default([]),
    conditional: z.boolean().default(false),
    single: z.boolean().default(false),
    mixed: z.boolean().default(false),
    exclude: z.array(problem).max(4).default([]),
    missing: z.array(pick(conditions)).max(6).default([]),
  })
  .refine(
    (g) =>
      !g.exclude.includes(g.problem) &&
      (g.problem !== 'open' || terms(g.facets ?? {}).length > 0 || g.actions.length > 0),
    '缺少可共享目标或目标已排除',
  )
export const searchRequest = z.strictObject({
  family: conceptRef.optional(),
  problem: problem.default('open'),
  facets: facet.optional(),
  actions: z.array(pick(actions)).max(8).default([]),
  limit: z.int().min(1).max(25).default(5),
})
export const outcome = z.strictObject({
  installation: z.uuid(),
  id: z.uuid(),
  revision: z.int().positive(),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  verdict: z.enum(['supports', 'refutes']),
  protocol: z.literal('synap.paired/1'),
  origin: z.enum(['independent', 'assisted']),
})
export const goals = z.strictObject({ goals: z.array(requestGoal).min(1).max(3) })
export type Goal = z.infer<typeof requestGoal>
export const relation = z.strictObject({
  from: end,
  to: end,
  port: z.union([branch, z.literal('entry')]),
  kind: z.enum(['routes_to', 'verifies', 'requires', 'conflicts', 'parallel', 'alternative']),
  scope: z.enum(['normal', 'calibrated', 'age']).default('normal'),
  days: z.int().min(1).max(365).default(90),
})
export type Relation = z.infer<typeof relation>
export const trial = z.strictObject({
  id: z.uuid(),
  revision: z.int().positive(),
  installation: z.uuid(),
  verdict: z.enum(['supports', 'refutes']),
  protocol: z.literal('paired-repeat-v1'),
})
export const step = z.strictObject({
  item: published,
  action: pick(actions),
  when: branch.optional(),
  conditional: z.boolean(),
  via: z.enum(['field', 'contract', 'routes_to', 'verifies', 'parallel']),
  link: end.optional(),
})
export const planSchema = z.strictObject({
  epoch: z.uuid(),
  cursor: z.int().nonnegative(),
  generation: z.int().nonnegative(),
  paths: z
    .array(
      z.strictObject({
        steps: z.array(step).max(3),
        reason: z.enum([
          'ready',
          'missing',
          'unsupported',
          'conflict',
          'unresolved',
          'revoked',
          'budget',
          'cycle',
          'depth',
          'requires-review',
          'awaiting-observation',
          'incomplete',
          'conditional',
          'parallel',
        ]),
      }),
    )
    .max(3),
  validFor: z.int().nonnegative(),
  adviceOnly: z.literal(true),
})
export type Plan = z.infer<typeof planSchema>
export type Step = z.infer<typeof step>
export const verification = z.strictObject({
  epoch: z.uuid(),
  cursor: z.int().nonnegative(),
  generation: z.int().nonnegative(),
})
export type Action = Method['steps'][number]
export type Port = Relation['port']
export function portAction(m: Method, p: Port): Action | undefined {
  if (p !== 'entry') return m.branches.find((b) => b.when === p)?.then
  return (
    m.steps.find((a) =>
      [
        'stages',
        'consistency',
        'duplicate',
        'lookup',
        'dependency',
        'inspectSuite',
        'locateCase',
        'parseDiagnostic',
      ].includes(a),
    ) ?? m.steps[0]
  )
}
// Closed v1 capability vocabulary. Similarity alone never creates a route.
export function demand(a: Action) {
  return (
    {
      timing: 'stages',
      consistency: 'consistency',
      duplicate: 'duplicate',
      lookup: 'lookup',
      dependency: 'dependency',
    } as Partial<Record<Action, Action>>
  )[a]
}
export function key(x: Published) {
  return x.id + '@' + x.revision
}
export function experiment(kind: string, scope: string) {
  return {
    control: '固定目标、输入、环境、计时口径和独立验收判据，先运行基线。',
    treatment:
      scope === 'age'
        ? '只改变缓存年龄，等耗时并分别独立读源值与返回值。'
        : scope === 'calibrated'
          ? '只改变已校准的计时对照，分别观察分段耗时。'
          : '只改变候选检查方法，复测原目标与对照。',
    prediction:
      kind === 'conflicts'
        ? '候选相互排斥，需追查适用范围。'
        : '若该衔接有用，原失败判据应在处理组稳定消失。',
    alternative: '负载、初始状态或其他并发改动造成差异。',
    refutation: '相同目标在两轮处理组仍失败，或结果方向反转。',
    stop: '未获授权、目标不一致、跳过、结果矛盾或不能隔离时停止。',
  }
}
