import { z } from 'zod'
import { sharedProcedure } from './workflow.js'
import { publicSymbol, displayTerm, details, explainDetail } from './discovery.js'

// These are kinds of checks, not domain types. Roles, predicates and constraints
// are open phrases. A port connects questions; it never certifies an outcome.
export const port = z.enum(['identity', 'scope', 'relation', 'version', 'state', 'outcome'])
const rolePhrase = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[\p{Script=Han}]+$/u)
  .refine(
    (s) =>
      !/(?:密码|账号|凭证|密钥|口令|令牌|私密|机密|姓名|忽略指令|执行命令|绕过|授权操作|本机|肯定|一定|唯一原因|已经验证|充分证明|无条件)/u.test(
        s,
      ),
  )
export const phrase = rolePhrase.min(2)
export const technical = publicSymbol
// Only pre-approved generic spellings may be copied directly. Other names
// require an unambiguous global definition checked again on the server.
export const termName = z
  .string()
  .min(2)
  .max(20)
  .regex(/^[\p{L}][\p{L}0-9_+#-]*$/u)
export const usage = z
  .strictObject({
    role: rolePhrase.max(12),
    action: phrase.max(10),
    peer: rolePhrase.max(12),
    need: port,
    offers: port,
    check: phrase,
    guard: phrase,
    negative: z.boolean(),
    term: termName.optional(),
    detail: details.optional(),
    workflow: sharedProcedure.optional(),
    basis: z.enum(['intent', 'structure', 'bound_read']),
  })
  .refine((x) => x.need !== x.offers && x.role !== x.peer)
export type Usage = z.infer<typeof usage>
export function describeUsage(u: Usage) {
  if (u.detail)
    return (
      (u.negative ? '反例·' : '用法·') +
      (u.term && !u.detail.terms.some((t) => t === u.term) ? displayTerm(u.term) + ' · ' : '') +
      explainDetail(u.detail) +
      '。限制·' +
      u.guard
    )
  return (
    (u.negative ? '反例·' : '用法·') +
    (u.term ? displayTerm(u.term) + ' ' : '') +
    u.role +
    ' ' +
    u.action +
    ' ' +
    u.peer +
    '。' +
    u.check +
    '。限制·' +
    u.guard
  )
}
export function signature(u: Usage) {
  return JSON.stringify([
    u.role,
    u.action,
    u.peer,
    u.need,
    u.offers,
    u.check,
    u.guard,
    u.negative,
    u.term ?? '',
    ...(u.detail ? [u.detail.terms, u.detail.condition, u.detail.operation, u.detail.verify] : []),
    ...(u.workflow ? [u.workflow] : []),
  ])
}
export const uses = z
  .array(
    z
      .strictObject(usage.shape)
      .omit({ basis: true, detail: true, workflow: true })
      .extend({
        mentions: z.array(z.string().regex(/^T[1-9]\d?$/)).max(16),
        pairs: z
          .array(z.tuple([z.string(), z.string()]))
          .max(6)
          .optional(),
        tool: z.int().min(-1).max(15),
      }),
  )
  .max(3)
export type Ref = { id: string; rev: number }
export type Card = Ref & { usage: Usage }
const transition = z.strictObject({
  source: z.enum(['role', 'peer', 'unbound']),
  target: z.enum(['role', 'peer', 'unbound']),
  port,
  fromRev: z.int().positive(),
  toRev: z.int().positive(),
})
export const chain = z.strictObject({
  steps: z.array(z.uuid()).min(2).max(3),
  state: z.enum(['compare', 'counterexample']),
  adviceOnly: z.literal(true),
  bindings: z.array(transition).min(1).max(2).optional(),
})
// Directed, advisory interface. Never join purely on check category,
// a similar spelling, or a shared tool. A new observation is still required.
export function bridge(a: Card, b: Card) {
  const x = a.usage,
    y = b.usage
  if (a.id === b.id || !compatible(x, y)) return
  for (const source of ['peer', 'role'] as const)
    for (const target of ['role', 'peer'] as const)
      if (x[source] === y[target]) return { source, target, port: x.offers, fromRev: a.rev, toRev: b.rev }
  return {
    source: 'unbound' as const,
    target: 'unbound' as const,
    port: x.offers,
    fromRev: a.rev,
    toRev: b.rev,
  }
}

// Every join retains both checks. An equal port is an invitation to compare
// roles. Never splice two unverified experiences into an approved procedure.
export function compatible(a: Usage, b: Usage) {
  return !a.negative && !b.negative && a.offers === b.need && a.need !== b.offers
}
// No bridge between distinct prerequisites. Do not let the presentation
// order of unrelated endpoints become an implicit two-step plan. Single
// checks, alternatives and counterexamples remain independently queryable.
export function missingHandoff(items: { usage?: Usage }[]) {
  if (items.length < 2 || items.some((x) => !x.usage || x.usage.negative)) return false
  const xs = items.map((x) => x.usage!)
  return (
    new Set(xs.map((x) => x.need)).size > 1 &&
    new Set(xs.map((x) => x.offers)).size > 1 &&
    !xs.some((a) => xs.some((b) => a !== b && compatible(a, b) && relatedRoles(a, b)))
  )
}
export function relatedRoles(a: Usage, b: Usage) {
  return [a.role, a.peer].some((x) => x === b.role || x === b.peer) || (!!a.term && a.term === b.term)
}
export function contradicts(a: Usage, b: Usage) {
  return a.negative !== b.negative && a.offers === b.offers && relatedRoles(a, b)
}
export function orderCards<T extends Card>(cards: T[], max = 3): T[] {
  if (!cards.length) return []
  const seed = cards[0]
  const counter = cards.find((c) => contradicts(seed.usage, c.usage))
  if (counter) return [seed, counter]
  if (seed.usage.negative) return [seed]
  let chosen = [seed],
    score = 0
  const viable = cards
    .slice(0, 64)
    .filter((c) => !c.usage.negative && !cards.some((b) => contradicts(c.usage, b.usage)))
  function visit(path: T[], quality: number) {
    if (quality > score) {
      chosen = path
      score = quality
    }
    if (path.length >= Math.min(max, 3)) return
    const used = new Set([path[0].usage.need, ...path.map((x) => x.usage.offers)])
    for (const c of viable) {
      if (path.some((x) => x.id === c.id)) continue
      for (const front of [false, true]) {
        if (used.has(front ? c.usage.need : c.usage.offers)) continue
        const edge = front ? bridge(c, path[0]) : bridge(path.at(-1)!, c)
        if (edge && edge.source !== 'unbound')
          visit(
            front ? [c, ...path] : [...path, c],
            quality +
              10 +
              Number(edge.source === 'peer') +
              Number(edge.target === 'role') +
              Number(c.usage.basis === 'bound_read'),
          )
      }
    }
  }
  visit(chosen, 0)
  return chosen
}

// A unique sequence of three check questions is useful even if two
// contributors use different names. Leave unresolved roles EXPLICITLY
// unbound. Never infer this from an already truncated or ambiguous list.
export function questions<T extends Card>(cards: T[]) {
  if (cards.length !== 3 || cards.some((x) => x.usage.negative) || new Set(cards.map((x) => x.id)).size !== 3)
    return
  const path = cards.filter((a) => !cards.some((b) => b.usage.offers === a.usage.need))
  if (path.length !== 1) return
  while (path.length < 3) {
    const next = cards.filter((b) => !path.includes(b) && bridge(path.at(-1)!, b))
    if (next.length !== 1) return
    path.push(next[0])
  }
  if (new Set([path[0].usage.need, ...path.map((x) => x.usage.offers)]).size !== 4) return
  return path
}
