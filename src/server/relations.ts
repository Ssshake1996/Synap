import { reconcile } from './concepts.js'
import type { Store, Sql } from './storage.js'
import { relation, trial, experiment, portAction, demand, type Relation } from '../shared/plan.js'
import { methodSchema, methodTerms, fp } from '../shared/method.js'
import { z } from 'zod'
export const decision = z.strictObject({
  id: z.uuid(),
  revision: z.int().positive(),
  action: z.enum(['approve', 'revoke', 'reopen']),
})
export const joinLive = ` FROM method_links l JOIN methods a ON a.id=l.src AND a.rev=l.src_rev AND a.state='active'
 JOIN methods b ON b.id=l.dst AND b.rev=l.dst_rev AND b.state='active' `
export const activeLinks = joinLive + ` WHERE l.state='active' AND l.expires>now() `
export async function note(q: Sql, event: string, id: string, rev: number, actor: string) {
  await q('UPDATE synap_meta SET generation=generation+1')
  await q('INSERT INTO audit(event,target,rev,actor) VALUES($1,$2,$3,$4)', [event, id, rev, actor])
}
export async function recordChange(q: Sql, id: string, rev: number, kind: string, actor: string) {
  if (
    kind !== 'publish' ||
    (
      await q(
        "SELECT 1 FROM methods WHERE id=$1 AND topic='open' UNION ALL SELECT 1 FROM memberships WHERE method=$1 LIMIT 1",
        [id],
      )
    ).length
  )
    await reconcile(q, id)
  const [{ cursor }] = await q('UPDATE synap_meta SET cursor=cursor+1 RETURNING cursor')
  await q('INSERT INTO changes(n,id,rev,kind) VALUES($1,$2,$3,$4)', [cursor, id, rev, kind])
  await note(q, kind, id, rev, actor)
}
// Hard dependencies point from the derived method to its prerequisite.
// Invalidate the transitive closure before invalidating the individual links.
export async function invalidate(q: Sql, id: string, includeRoot = false) {
  const rows = await q(
    `WITH RECURSIVE impact(id) AS (
 SELECT $1::uuid UNION SELECT l.src FROM method_links l JOIN impact p ON l.dst=p.id
 WHERE l.kind='requires' AND l.state='active') SELECT id FROM impact`,
    [id],
  )
  const ids = rows.map((r) => r.id)
  const affected = includeRoot ? ids : ids.filter((x) => x !== id)
  if (affected.length) {
    await q(
      "INSERT INTO quarantine(id,reason) SELECT unnest($1::uuid[]),'dependency' ON CONFLICT DO NOTHING",
      [affected],
    )
    const down = await q(
      "UPDATE methods SET rev=rev+1,state='hidden',updated=now() WHERE id=ANY($1::uuid[]) AND state='active' RETURNING id,rev,card",
      [affected],
    )
    for (const a of down) {
      await q("INSERT INTO revisions(id,rev,actor,card) VALUES($1,$2,'dependency',$3)", [
        a.id,
        a.rev,
        JSON.stringify(a.card),
      ])
      await recordChange(q, a.id, a.rev, 'hide', 'dependency')
    }
  }
  await q('DELETE FROM semantic WHERE id=ANY($1::uuid[])', [ids])
  const removed = await q(
    "UPDATE method_links SET state='stale',rev=rev+1,updated=now() WHERE (src=ANY($1::uuid[]) OR dst=ANY($1::uuid[])) AND state IN('active','proposed') RETURNING id,rev",
    [ids],
  )
  if (removed.length) await note(q, 'links_stale', id, removed.length, 'system')
}
export async function indexTerms(q: Sql, id: string, card: unknown) {
  const m = methodSchema.parse(card)
  await q('UPDATE methods SET terms=$2 WHERE id=$1', [id, methodTerms(m)])
}
export class Relations {
  constructor(readonly store: Store) {}
  async suggest(input: unknown, actor: 'operator' | 'discovery' = 'operator') {
    const a = relation.parse(input)
    if (a.from.id === a.to.id) throw Error('self relation')
    return this.store.write(async (q) => {
      const current = async (e: Relation['from']) => {
        const [r] = await q("SELECT card FROM methods WHERE id=$1 AND rev=$2 AND state='active'", [
          e.id,
          e.revision,
        ])
        if (!r) throw Error('stale endpoint')
        return methodSchema.parse(r.card)
      }
      const src = await current(a.from),
        dst = await current(a.to)
      if (src.pattern && dst.pattern && src.pattern.scope !== dst.pattern.scope)
        throw Error('incompatible comparison scope')
      if ((src.problem === 'toolStatus') !== (dst.problem === 'toolStatus')) throw Error('incompatible scope')
      if (!portAction(src, a.port)) throw Error('missing source port')
      if (
        ['parallel', 'conflicts'].includes(a.kind) &&
        (!portAction(dst, a.port) || src.problem !== dst.problem)
      )
        throw Error('incompatible scope')
      if (
        a.scope === 'age' &&
        (dst.problem !== 'cache' ||
          !(
            dst.steps.includes('consistency') ||
            (dst.recovery && dst.steps.includes('checkValue') && dst.verify === 'readback')
          ))
      )
        throw Error('invalid age control')
      if (a.scope === 'calibrated' && !dst.steps.includes('stages')) throw Error('invalid clock control')
      const args = [a.from.id, a.from.revision, a.to.id, a.to.revision, a.port, a.kind, a.scope]
      const [row] = await q(
        `INSERT INTO method_links(src,src_rev,dst,dst_rev,port,kind,scope,actor,expires)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9::int*interval '1 day') ON CONFLICT DO NOTHING RETURNING id,rev,state`,
        [...args, actor, a.days],
      )
      if (row) {
        await note(q, 'hypothesis', row.id, row.rev, actor)
        return row
      }
      return (
        await q(
          'SELECT id,rev,state FROM method_links WHERE src=$1 AND src_rev=$2 AND dst=$3 AND dst_rev=$4 AND port=$5 AND kind=$6 AND scope=$7',
          args,
        )
      )[0]
    })
  }
  async vote(input: unknown) {
    const a = trial.parse(input)
    return this.store.write(async (q) => {
      const [r] = await q(
        'SELECT l.*' +
          joinLive +
          "WHERE l.id=$1 AND l.rev=$2 AND l.state IN('proposed','active') AND l.expires>now()",
        [a.id, a.revision],
      )
      if (!r) return { state: 'stale' }
      const inserted = await q(
        `INSERT INTO trials(link,installation,revision,verdict) VALUES($1,$2,$3,$4)
    ON CONFLICT(link,installation,revision) DO UPDATE SET verdict='refutes' WHERE trials.verdict='supports' AND excluded.verdict='refutes' RETURNING link`,
        [a.id, a.installation, a.revision, a.verdict],
      )
      if (!inserted.length) return { state: 'duplicate' }
      await note(q, 'trial_' + a.verdict, r.id, r.rev, 'client')
      if (a.verdict === 'refutes') {
        // A report may suspend a route, never delete a method or activate an edge.
        if (r.kind === 'requires' && r.state === 'active') await invalidate(q, r.src, true)
        await q("UPDATE method_links SET state='blocked',rev=rev+1,updated=now() WHERE id=$1", [a.id])
      }
      return { state: 'recorded' }
    })
  }
  async decide(input: unknown) {
    const a = decision.parse(input)
    return this.store.write(async (q) => {
      const [r] = await q('SELECT l.*,l.expires<=now() expired' + joinLive + ' WHERE l.id=$1 AND l.rev=$2', [
        a.id,
        a.revision,
      ])
      if (!r) throw Error('stale link')
      const approve = a.action === 'approve',
        reopen = a.action === 'reopen'
      if (approve && (r.state !== 'proposed' || r.expired)) throw Error('not open')
      if (reopen && r.state !== 'blocked' && !r.expired) throw Error('not blocked')
      if (approve && ['routes_to', 'verifies', 'parallel'].includes(r.kind)) {
        const [valid] = await q("SELECT 1 FROM trials WHERE link=$1 AND revision=$2 AND verdict='supports'", [
          a.id,
          a.revision,
        ])
        if (!valid) throw Error('independent trial required')
      }
      if (r.kind === 'requires') {
        if (approve) {
          const cycle = await q(
            `WITH RECURSIVE chain(id) AS (SELECT $1::uuid UNION SELECT dst FROM method_links JOIN chain c ON src=c.id WHERE state='active' AND kind='requires') SELECT 1 FROM chain WHERE id=$2`,
            [r.dst, r.src],
          )
          if (cycle.length) throw Error('cycle')
        } else if (r.state === 'active') await invalidate(q, r.src, true)
      }
      const state = approve ? 'active' : reopen ? 'proposed' : 'blocked'
      await q(
        `UPDATE method_links SET state=$2,rev=rev+1,updated=now(),expires=CASE WHEN $3 THEN now()+interval '90 days' WHEN kind='requires' AND $2='active' THEN 'infinity'::timestamptz ELSE expires END WHERE id=$1`,
        [a.id, state, reopen],
      )
      await note(q, 'link_' + state, a.id, a.revision + 1, 'operator')
      return { state }
    })
  }
  async list(operator = false, topic?: string) {
    const rows = await this.store.read(
      `SELECT l.id,l.rev,l.src,l.src_rev,l.dst,l.dst_rev,l.kind,l.port,l.scope,l.state,l.actor,l.expires::text,l.expires<=now() expired,
  a.topic AS source,b.topic AS target,a.card AS origin,b.card AS destination,
  (SELECT count(*)::int FROM trials t WHERE t.link=l.id AND t.revision=l.rev AND verdict='supports') support,
  (SELECT count(*)::int FROM trials t WHERE t.link=l.id AND verdict='refutes') counter` +
        joinLive +
        `WHERE ($1 OR (l.state='proposed' AND l.expires>now() AND l.kind IN ('routes_to','verifies','parallel')))
  AND ($2::text IS NULL OR a.topic=$2) ORDER BY l.updated DESC,l.id LIMIT 80`,
      [operator, topic ?? null],
    )
    return rows.map((r) => ({ ...r, experiment: experiment(r.kind, r.scope) }))
  }
  async discover(limit = 12) {
    // Direction comes from a verified exit vocabulary. A match only nominates an experiment.
    const rows = await this.store.read(
      `SELECT a.id AS src,a.rev src_rev,b.id dst,b.rev dst_rev,e->>'when' port,e->>'then' action
   FROM methods a CROSS JOIN LATERAL jsonb_array_elements(a.card->'branches') e
   JOIN LATERAL (SELECT id,rev FROM methods m WHERE m.state='active' AND m.id<>a.id AND m.terms @> ARRAY['stages']::text[] AND m.topic='slow'
   AND NOT EXISTS (SELECT 1 FROM method_links l WHERE l.src=a.id AND l.dst=m.id AND l.port=e->>'when')
   ORDER BY updated DESC LIMIT 2) b ON true
   WHERE a.state='active' AND a.terms @> ARRAY['timing']::text[] AND e->>'then'='timing' ORDER BY a.updated DESC LIMIT $1`,
      [limit],
    )
    for (const r of rows)
      await this.suggest(
        {
          from: { id: r.src, revision: r.src_rev },
          to: { id: r.dst, revision: r.dst_rev },
          port: r.port,
          kind: 'routes_to',
        },
        'discovery',
      )
    const controls = await this.store.read(
      `SELECT a.id AS src,a.rev AS src_rev,b.id AS dst,b.rev AS dst_rev
      FROM methods a JOIN LATERAL (
        SELECT m.id,m.rev FROM methods m WHERE m.state='active' AND m.topic='cache'
        AND m.card ? 'recovery' AND m.card->>'verify'='readback' AND m.card->'steps' ? 'checkValue'
        AND NOT EXISTS(SELECT 1 FROM method_links l WHERE l.src=a.id AND l.dst=m.id AND l.port='timeout')
        ORDER BY m.updated DESC,m.id LIMIT 2
      ) b ON true WHERE a.state='active' AND a.topic='slow' AND a.card->'steps' ? 'stages'
      AND a.card->'branches' @> '[{"when":"timeout","then":"logs"}]'::jsonb
      ORDER BY a.updated DESC,a.id LIMIT $1`,
      [Math.max(0, limit - rows.length)],
    )
    for (const r of controls)
      await this.suggest(
        {
          from: { id: r.src, revision: r.src_rev },
          to: { id: r.dst, revision: r.dst_rev },
          port: 'timeout',
          kind: 'verifies',
          scope: 'age',
        },
        'discovery',
      )
    return rows.length + controls.length
  }
}
