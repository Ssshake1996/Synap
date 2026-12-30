import { z } from 'zod'
import {
  compatible,
  bridge,
  questions,
  contradicts,
  orderCards,
  relatedRoles,
  technical,
  type Usage,
  type Ref,
  type Card,
} from '../shared/usage.js'
import type { Sql } from './storage.js'
import { deniedName, type PendingItem } from '../shared/claims.js'
export class MissingDefinition extends Error {}
export const usageDDL = `
CREATE INDEX IF NOT EXISTS knowledge_reverse_name ON knowledge(project,edition,lower(body->>'value')) WHERE state='active' AND body->>'kind'='definition';
CREATE TABLE IF NOT EXISTS usage_assessments(
 a uuid,ar int,b uuid,br int,hypothesis text NOT NULL,disproof text NOT NULL,reviewed timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(a,ar,b,br));
CREATE TABLE IF NOT EXISTS usage_edges(
 a uuid,ar int,b uuid,br int,kind text NOT NULL,PRIMARY KEY(a,ar,b,br,kind));
CREATE INDEX IF NOT EXISTS usage_incoming ON usage_edges(b,br);
CREATE INDEX IF NOT EXISTS usage_ports ON knowledge((body->'usage'->>'need')) WHERE state='pending' AND body ? 'usage';
CREATE INDEX IF NOT EXISTS usage_end ON knowledge((body->'usage'->>'offers')) WHERE state='pending' AND body ? 'usage';
CREATE TABLE IF NOT EXISTS usage_retractions(request uuid PRIMARY KEY,origin uuid NOT NULL);
`
export const retraction = z.strictObject({ correct: z.uuid(), origin: z.uuid() })
export const dependencies = z
  .array(z.strictObject({ id: z.uuid(), rev: z.int().positive() }))
  .min(1)
  .max(3)

// Links inferred by overlap are suggestions. Only a service operator may make
// the validity of a revision depend on the cited upstream revisions.
export async function connectUsage(q: Sql, ref: Ref, u: Usage) {
  if (u.term && !technical.safeParse(u.term).success) {
    const defs = await q(
      `SELECT id,rev,body FROM knowledge WHERE state='active' AND project='' AND edition='' AND subject=$1 AND body->>'kind' IN ('definition','counterexample') LIMIT 2`,
      [u.term.toLowerCase()],
    )
    if (
      defs.length !== 1 ||
      defs[0].body.kind !== 'definition' ||
      defs[0].body.subject !== u.term ||
      deniedName(defs[0].body) ||
      defs[0].body.condition ||
      defs[0].body.related.length
    )
      throw new MissingDefinition()
    await q("INSERT INTO usage_edges VALUES($1,$2,$3,$4,'names') ON CONFLICT DO NOTHING", [
      ref.id,
      ref.rev,
      defs[0].id,
      defs[0].rev,
    ])
  }
  const matches = await q(
    `SELECT id,rev,body FROM knowledge WHERE state='pending' AND body ? 'usage' AND id<>$1
 AND (body->'usage'->>'need'=$2 OR body->'usage'->>'offers'=ANY($3::text[]))
 AND words && (SELECT words FROM knowledge WHERE id=$1)
 ORDER BY seq DESC LIMIT 24`,
    [ref.id, u.offers, [u.need, u.offers]],
  )
  for (const other of matches) {
    const v: Usage = other.body.usage
    const equivalentPorts = u.offers === v.offers && u.need === v.need
    const kind = contradicts(u, v)
      ? 'opposes'
      : relatedRoles(u, v) && (compatible(u, v) || compatible(v, u))
        ? 'compare'
        : equivalentPorts && !u.negative && !v.negative && relatedRoles(u, v)
          ? 'alternative'
          : undefined
    if (!kind) continue
    const [a, b] = compatible(v, u) ? [other, ref] : [ref, other]
    await q('INSERT INTO usage_edges VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [
      a.id,
      a.rev,
      b.id,
      b.rev,
      kind,
    ])
  }
}
export async function requireBasis(q: Sql, ref: Ref, bases: Ref[]) {
  for (const b of bases) {
    if (
      b.id === ref.id ||
      !(
        await q(`SELECT 1 FROM knowledge WHERE id=$1 AND rev=$2 AND state='pending' AND body ? 'usage'`, [
          b.id,
          b.rev,
        ])
      ).length
    )
      throw Error('stale usage basis')
    await q("INSERT INTO usage_edges VALUES($1,$2,$3,$4,'requires')", [ref.id, ref.rev, b.id, b.rev])
  }
}
export async function invalidateUsage(q: Sql, id: string) {
  await q('DELETE FROM usage_assessments WHERE a=$1 OR b=$1', [id])
  // UNION terminates even if an older database contains a cycle. Retrieval's
  // two-hop budget does not apply to invalidation.
  const affected = await q(
    `WITH RECURSIVE gone(id) AS (
 SELECT $1::uuid UNION
 SELECT e.a FROM usage_edges e JOIN gone g ON g.id=e.b
 JOIN knowledge k ON k.id=e.a AND k.rev=e.ar AND k.state='pending' WHERE e.kind IN ('requires','names'))
 UPDATE knowledge SET state='stale',rev=rev+1,seq=nextval('knowledge_seq')
 WHERE id IN (SELECT id FROM gone) AND id<>$1 AND state='pending' RETURNING id,rev`,
    [id],
  )
  for (const d of affected) {
    await q("INSERT INTO knowledge_history(id,rev,event) VALUES($1,$2,'stale')", [d.id, d.rev])
    await q('DELETE FROM usage_assessments WHERE a=$1 OR b=$1', [d.id])
  }
}
export async function neighborhood(q: Sql, roots: Ref[]) {
  if (!roots.length) return []
  const rows = await q(
    `WITH anchors AS (
 SELECT id,rev FROM knowledge WHERE state='pending' AND (id,rev) IN (SELECT * FROM unnest($1::uuid[],$2::int[]))
 ) SELECT DISTINCT k.id,k.rev,k.body FROM anchors r JOIN usage_edges e ON
 (e.a=r.id AND e.ar=r.rev) OR (e.b=r.id AND e.br=r.rev)
 JOIN knowledge k ON k.state='pending' AND ((k.id=e.a AND k.rev=e.ar) OR (k.id=e.b AND k.rev=e.br))
 WHERE k.id<>r.id AND k.body ? 'usage' LIMIT 24`,
    [roots.map((r) => r.id), roots.map((r) => r.rev)],
  )
  return rows
}
export function orderPending(rows: PendingItem[]) {
  const patterns = rows.filter((r): r is PendingItem & Card => !!r.usage)
  if (!rows[0]?.usage) return rows.slice(0, 3)
  const ordered = orderCards(patterns)
  // Keep an independently relevant question even when its precondition
  // makes it a sibling rather than a serial step. It is not part of the path.
  if (ordered.length === 2 && !ordered.some((x) => x.usage.negative)) {
    const extra = rows.find(
      (x) =>
        !ordered.some((y) => y.id === x.id) &&
        x.usage &&
        !x.usage.negative &&
        !ordered.some((y) => y.usage.offers === x.usage?.offers),
    )
    if (extra) return [...ordered, extra]
  }
  return ordered.length > 1 ? ordered : rows.slice(0, 3)
}
export function chainOf(rows: PendingItem[], allowQuestions = false) {
  if (rows.length < 2 || !rows.every((x) => x.usage)) return
  if (rows.length === 2 && contradicts(rows[0].usage!, rows[1].usage!))
    return { steps: rows.map((r) => r.id), state: 'counterexample' as const, adviceOnly: true as const }
  const cards = rows as (PendingItem & Card)[]
  const serial = (allowQuestions && questions(cards)) || orderCards(cards)
  if (serial.length < 2 || serial.some((x) => x.usage.negative)) return
  return {
    steps: serial.map((r) => r.id),
    bindings: serial.slice(1).map((item, i) => bridge(serial[i], item)!),
    state: 'compare' as const,
    adviceOnly: true as const,
  }
}
