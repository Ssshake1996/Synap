import { z } from 'zod'
import { conceptRef, facet } from '../shared/learning.js'
import type { Store, Sql } from './storage.js'
import { fp, methodSchema, sha } from '../shared/method.js'
import { directory, type Facet, type Pattern } from '../shared/learning.js'
import { outcome } from '../shared/plan.js'

// Membership is a derived index. Neither a label change nor a split changes the method hash.
// A family groups parallel procedures by mechanism, with separate scoped subfamilies.
export const conceptDecision = conceptRef.extend({
  decision: z.enum(['promote', 'disable', 'reconsider']),
  independent: z.boolean().default(false),
  distinguishingControl: z.boolean().default(false),
})
export const family = (p: Pattern) => sha(JSON.stringify([p.factor, p.measure, p.unit, p.direction]))
export async function reconcile(q: Sql, id: string) {
  const old = await q('DELETE FROM memberships WHERE method=$1 RETURNING concept', [id])
  const [r] = await q("SELECT rev,card FROM methods WHERE id=$1 AND state='active' AND card ? 'pattern'", [
    id,
  ])
  const p = r && methodSchema.parse(r.card).pattern
  const affected = new Set<string>(old.map((x) => x.concept))
  if (p) {
    const base = family(p)
    for (const [key, definition] of [
      [base, { factor: p.factor, measure: p.measure, unit: p.unit, direction: p.direction }],
      [
        sha(base + p.scope),
        {
          factor: p.factor,
          measure: p.measure,
          unit: p.unit,
          direction: p.direction,
          scope: p.scope,
          parent: base,
        },
      ],
    ] as const) {
      await q(
        "INSERT INTO concepts(id,rev,definition,state) VALUES($1,1,$2,'candidate') ON CONFLICT DO NOTHING",
        [key, JSON.stringify(definition)],
      )
      await q('INSERT INTO memberships(method,rev,concept) VALUES($1,$2,$3)', [id, r.rev, key])
      affected.add(key)
    }
  }
  for (const key of affected) {
    const [stats] = await q(
      `SELECT count(DISTINCT m.method)::int AS members,
      count(DISTINCT o.installation) FILTER(WHERE o.verdict='supports' AND o.origin='independent')::int AS confirmations,
      count(*) FILTER(WHERE o.verdict='refutes')::int AS doubts
      FROM memberships m JOIN methods a ON a.id=m.method AND a.rev=m.rev AND a.state='active'
      LEFT JOIN observations o ON o.method=m.method AND o.rev=m.rev WHERE m.concept=$1`,
      [key],
    )
    // Two sources do not prove independence. Keep inferred groupings provisional until
    // an operator has checked the separate lineage and the discriminating negative control.
    const state = !stats.members
      ? 'retired'
      : stats.doubts
        ? 'contested'
        : stats.confirmations >= 2
          ? 'corroborated'
          : 'candidate'
    await q(
      `UPDATE concepts SET rev=rev+1,state=$2,n=nextval('concepts_n_seq') WHERE id=$1 AND state IS DISTINCT FROM $2 AND state<>'disabled' AND NOT(state='verified' AND $2='corroborated')`,
      [key, state],
    )
  }
}
export class Concepts {
  constructor(private store: Store) {}
  async decide(input: unknown) {
    const a = conceptDecision.parse(input)
    return this.store.write(async (q) => {
      const [row] = await q('SELECT state,definition FROM concepts WHERE id=$1 AND rev=$2', [a.id, a.rev])
      if (!row) throw Error('stale definition')
      const [member] = await q(
        "SELECT m.method FROM memberships m JOIN methods t ON t.id=m.method AND t.rev=m.rev AND t.state='active' WHERE concept=$1 LIMIT 1",
        [a.id],
      )
      if (!member) throw Error('missing active member')
      const promote = a.decision === 'promote'
      if (
        promote &&
        (!a.independent || !a.distinguishingControl || row.state !== 'corroborated' || !row.definition.scope)
      )
        throw Error('independent origins and negative control required')
      if (a.decision === 'reconsider' && row.state !== 'disabled') throw Error('concept is not disabled')
      const state = promote ? 'verified' : a.decision === 'disable' ? 'disabled' : 'candidate'
      await q("UPDATE concepts SET rev=rev+1,state=$2,n=nextval('concepts_n_seq') WHERE id=$1", [a.id, state])
      if (a.decision === 'reconsider') await reconcile(q, member.method)
      await q('UPDATE synap_meta SET generation=generation+1')
      await q("INSERT INTO audit(event,target,rev,actor) VALUES($1,$2,$3,'operator')", [
        'concept_' + a.decision,
        member.method,
        a.rev,
      ])
      return (await q('SELECT id,rev,state FROM concepts WHERE id=$1', [a.id]))[0]
    })
  }
  async lookup(raw: unknown): Promise<Facet | undefined> {
    const ref = conceptRef.parse(raw)
    const [row] = await this.store.read(
      "SELECT definition FROM concepts WHERE id=$1 AND rev=$2 AND state IN('corroborated','verified')",
      [ref.id, ref.rev],
    )
    if (!row) return
    const { parent, ...shape } = row.definition
    return facet.parse(shape)
  }
  async cursor() {
    const [r] = await this.store.read('SELECT coalesce(max(n),0)::float8 AS n FROM concepts')
    return r.n
  }
  async page(after: number) {
    const rows = await this.store.read(
      "SELECT id,rev,state,CASE WHEN state IN('retired','disabled') THEN NULL ELSE definition END AS definition,n::float8 AS n FROM concepts WHERE n>$1 ORDER BY n LIMIT 65",
      [after],
    )
    const entries = rows.slice(0, 64)
    return {
      through: entries.at(-1)?.n ?? after,
      more: rows.length > 64,
      entries,
      ...(!after ? { directory } : {}),
    }
  }
  async find(facets: Facet = {}, limit = 5) {
    if (facets.operation) return []
    const { operation, ...selected } = facets
    return this.store.read(
      `SELECT id,rev,state,definition FROM concepts WHERE state IN ('candidate','corroborated','verified') AND definition @> $1::jsonb ORDER BY n DESC LIMIT $2`,
      [JSON.stringify(selected), limit],
    )
  }
  async accept(raw: unknown) {
    const a = outcome.parse(raw)
    return this.store.write(async (q) => {
      const [m] = await q("SELECT card FROM methods WHERE id=$1 AND rev=$2 AND state='active'", [
        a.id,
        a.revision,
      ])
      if (!m || !m.card.pattern || fp(m.card) !== a.hash) return { state: 'stale' }
      const changed = await q(
        `INSERT INTO observations(method,rev,installation,verdict,origin) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT(method,rev,installation) DO UPDATE SET verdict='refutes' WHERE observations.verdict='supports' AND excluded.verdict='refutes' RETURNING method`,
        [a.id, a.revision, a.installation, a.verdict, a.origin],
      )
      if (!changed.length) return { state: 'duplicate' }
      if (a.verdict === 'refutes') {
        await q(
          "INSERT INTO reports(id,rev,reason) VALUES($1,$2,'missing_condition') ON CONFLICT DO NOTHING",
          [a.id, a.revision],
        )
        await q('UPDATE methods SET review_at=now() WHERE id=$1', [a.id])
      }
      await reconcile(q, a.id)
      await q('UPDATE synap_meta SET generation=generation+1')
      await q("INSERT INTO audit(event,target,rev,actor) VALUES($1,$2,$3,'client')", [
        'paired_' + a.verdict,
        a.id,
        a.revision,
      ])
      return { state: 'recorded' }
    })
  }
}
