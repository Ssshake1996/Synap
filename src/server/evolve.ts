import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import { dictionary, methodSchema, fp, type Method } from '../shared/method.js'
import { Catalog } from './catalog.js'

const condition = z.enum(Object.keys(dictionary.conditions) as [string, ...string[]])
export const evaluation = z.strictObject({
  action: z.enum(['keep', 'isolate', 'narrow']),
  condition: condition.nullable(),
})
export type Evaluation = z.infer<typeof evaluation>
export type Evaluate = (input: {
  method: Method
  signals: string[]
  alternatives: Method[]
}) => Promise<Evaluation>
// A periodic model may only narrow an existing scope using a dependency actually present in the method.
const prerequisites: Record<string, string[]> = {
  clock: ['wait', 'timing', 'stages'],
  serial: ['group', 'reverse', 'serial'],
  fixture: ['fixinput', 'compare'],
  isolate: ['reset', 'single'],
  compare: ['baseline', 'compare'],
  identity: ['binding', 'refresh'],
  observe: ['consistency', 'inspect'],
  counter: ['duplicate', 'resources'],
  reversible: ['rollback', 'change', 'clean'],
  safe: ['change', 'rollback', 'clean', 'parallel'],
}
export async function maintain(db: Catalog, review: Evaluate, limit = 8) {
  const q = db.store.read
  const due = await q(
    "SELECT id,rev,card FROM methods WHERE state='active' AND review_at<=now() ORDER BY review_at,id LIMIT $1",
    [limit],
  )
  for (const row of due) {
    const method = methodSchema.parse(row.card)
    const signals = (
      await q('SELECT reason FROM reports WHERE id=$1 AND rev=$2 AND open', [row.id, row.rev])
    ).map((r) => r.reason)
    const alternatives = (await db.related(row.id)).alternatives.map((r) => r.method)
    let decision: Evaluation
    try {
      decision = evaluation.parse(await review({ method, signals, alternatives }))
    } catch {
      await q("UPDATE methods SET review_at=now()+interval '30 minutes' WHERE id=$1 AND rev=$2", [
        row.id,
        row.rev,
      ])
      continue
    }
    if (
      decision.action === 'narrow' &&
      decision.condition &&
      prerequisites[decision.condition]?.some((k) => method.steps.includes(k as any))
    ) {
      const tightened = methodSchema.safeParse({
        ...method,
        preconditions: [...method.preconditions, decision.condition],
      })
      if (tightened.success && fp(tightened.data) !== fp(method)) {
        // Same independent candidate review, stale-version, permanent-ban and idempotency checks as a client proposal.
        await db.submit(
          { requestId: randomUUID(), base: { id: row.id, revision: row.rev }, method: tightened.data },
          '00000000-0000-4000-8000-000000000000',
        )
      }
    }
    if (decision.action === 'isolate' && signals.length) {
      try {
        await db.govern(row.id, 'hide', row.rev, 'model')
      } catch {
        /* superseded during review */
      }
      continue
    }
    await db.store.write(async (lock) => {
      const r = await lock(
        "UPDATE methods SET review_at=now()+interval '7 days' WHERE id=$1 AND rev=$2 AND state='active' RETURNING id",
        [row.id, row.rev],
      )
      if (r.length)
        await lock("INSERT INTO audit(event,target,rev,actor) VALUES($1,$2,$3,'model')", [
          'review_' + decision.action,
          row.id,
          row.rev,
        ])
    })
  }
  return due.length
}
