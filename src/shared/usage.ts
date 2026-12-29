import { z } from 'zod'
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
  ])
}
export const uses = z
  .array(
    z
      .strictObject(usage.shape)
      .omit({ basis: true, detail: true })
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
export const chain = z.strictObject({
  steps: z.array(z.uuid()).min(2).max(3),
  state: z.enum(['compare', 'counterexample']),
  adviceOnly: z.literal(true),
})

// Every join retains both checks. An equal port is an invitation to compare
// roles. Never splice two unverified experiences into an approved procedure.
export function compatible(a: Usage, b: Usage) {
  return !a.negative && !b.negative && a.offers === b.need && a.need !== b.offers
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
  const chosen = [seed]
  const used = new Set([seed.usage.need, seed.usage.offers])
  for (let hop = 0; hop < Math.min(2, max - 1); hop++) {
    const first = chosen[0].usage,
      last = chosen.at(-1)!.usage
    const options = cards
      .filter((c) => !chosen.some((x) => x.id === c.id) && !cards.some((b) => contradicts(c.usage, b.usage)))
      .flatMap((c) => {
        const u = c.usage
        if (!used.has(u.offers) && compatible(last, u))
          return [{ card: c, front: false, score: Number(relatedRoles(last, u)) }]
        if (!used.has(u.need) && compatible(u, first))
          return [{ card: c, front: true, score: Number(relatedRoles(u, first)) }]
        return []
      })
      .sort((x, y) => y.score - x.score)
    const best = options[0]
    if (!best) break
    if (best.front) chosen.unshift(best.card)
    else chosen.push(best.card)
    used.add(best.card.usage.need)
    used.add(best.card.usage.offers)
  }
  return chosen
}
