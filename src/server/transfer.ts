import type { Store } from './storage.js'
import { fold, type Claim, type KnowledgeResult } from '../shared/claims.js'

type Step = Pick<Claim, 'subject' | 'predicate' | 'condition' | 'value'>
type Path = { project: string; origins: string[]; chain: Step[] }
const step = (c: Claim): Step => ({
  subject: c.subject,
  predicate: c.predicate,
  value: c.value,
  condition: c.condition,
})

// Recompute on demand. Each supporting project must have the same complete,
// unambiguous procedure chain. Separately marked proposals below never
// count as witnessed chains, links or independent evidence.
export async function transferable(
  db: Store,
  project: string,
  keys: string[],
  given?: string[],
): Promise<KnowledgeResult['hypotheses']> {
  const rows = await db.read(
    `
 WITH RECURSIVE route AS (
   SELECT a.id,a.rev,a.project,a.body,a.refs,0 AS hops, ARRAY[a.id] AS seen,
    ARRAY[a.body] AS bodies
   FROM knowledge a
   WHERE a.project<>'' AND a.project<>$1 AND a.subject=ANY($2::text[])
    AND a.state='active' AND a.body->>'kind'='procedure'
   UNION ALL
   SELECT b.id,b.rev,b.project,b.body,b.refs,r.hops+1,r.seen||b.id,r.bodies||ARRAY[b.body]
   FROM route r JOIN knowledge_links link ON link.src=r.id AND link.src_rev=r.rev
    JOIN knowledge b ON b.id=link.dst AND b.rev=link.dst_rev
   WHERE r.hops<2 AND cardinality(r.refs)=1 AND b.subject=r.refs[1]
    AND b.body->>'kind'='procedure' AND b.state='active' AND NOT b.id=ANY(r.seen)
    AND (SELECT count(*) FROM knowledge_links l WHERE l.src=r.id AND l.src_rev=r.rev)=1
 )
 SELECT r.project,r.bodies,
  ARRAY(SELECT kr.origin FROM unnest(r.seen) WITH ORDINALITY p(id,pos)
    JOIN knowledge k ON k.id=p.id
    JOIN knowledge_receipts kr ON kr.node=k.id AND kr.digest=k.digest AND kr.status='published'
    ORDER BY p.pos) AS origins
 FROM route r WHERE cardinality(r.refs)=0 AND NOT EXISTS(
  SELECT 1 FROM knowledge a JOIN knowledge b ON a.project=b.project AND a.edition=b.edition
   AND a.subject=b.subject AND b.state='active'
   WHERE a.id=ANY(r.seen) AND (b.body->>'kind'='counterexample' OR (b.slot=a.slot AND b.digest<>a.digest)))
 ORDER BY r.project,r.id LIMIT 129`,
    [project, keys],
  )
  if (rows.length > 128) return []
  const groups = new Map<string, Path[]>()
  for (const r of rows) {
    const chain: Step[] = r.bodies.map(step)
    if (
      r.origins.length !== chain.length ||
      chain.some((c) => given && c.condition && !given.includes(fold(c.condition)))
    )
      continue
    const key = JSON.stringify(chain)
    const paths = groups.get(key) ?? []
    paths.push({ project: r.project, origins: r.origins, chain })
    groups.set(key, paths)
  }
  const suggestions: KnowledgeResult['hypotheses'] = []
  for (const paths of groups.values()) {
    const support = new Set(paths.map((x) => x.project)).size
    if (
      support < 2 ||
      !paths.some((a) =>
        paths.some((b) => a.project !== b.project && a.origins.every((o, i) => o !== b.origins[i])),
      )
    )
      continue
    const [root, ...deps] = paths[0].chain
    suggestions.push({
      status: 'hypothesis',
      ...root,
      support,
      ...(deps.length ? { steps: deps.reverse() } : {}),
    })
  }
  const missing = keys.filter((k) => !suggestions.some((x) => fold(x.subject) === k))
  if (missing.length) suggestions.push(...(await assemble(db, project, missing, given)))
  // Preserve the order of matched search terms before limiting the result.
  // Otherwise three incidental leaf methods can evict the only relevant root.
  return suggestions
    .sort(
      (a, b) =>
        keys.indexOf(fold(a.subject)) - keys.indexOf(fold(b.subject)) ||
        b.support - a.support ||
        a.subject.localeCompare(b.subject),
    )
    .slice(0, 3)
}

type Fragment = { action: Step; refs: string[]; support: number }
// An unresolved reference can suggest a test only when it was never linked
// locally. A removed, disputed or stale child must not become an open slot.
async function fragments(db: Store, project: string, keys: string[], roots: boolean) {
  const rows = await db.read(
    `
 SELECT a.project,a.subject,a.refs,a.body,r.origin,
   (NOT EXISTS (SELECT 1 FROM knowledge_links l WHERE l.src=a.id)
    AND NOT EXISTS (SELECT 1 FROM knowledge b WHERE b.project=a.project AND b.edition=a.edition
      AND b.subject=ANY(a.refs))
    AND NOT EXISTS (SELECT 1 FROM knowledge b WHERE b.project=a.project AND b.edition=a.edition
      AND b.subject=a.subject AND b.state='active' AND b.id<>a.id AND
        (b.body->>'kind'='counterexample' OR (b.slot=a.slot AND b.digest<>a.digest)))
    AND NOT EXISTS (SELECT 1 FROM knowledge_reviews v JOIN knowledge b ON
       (v.a=b.id AND v.ar=b.rev AND v.b=a.id AND v.br=a.rev)
       OR (v.b=b.id AND v.br=b.rev AND v.a=a.id AND v.ar=a.rev)
       WHERE b.state='active' AND v.result IN ('conflict','uncertain'))) AS eligible
 FROM knowledge a LEFT JOIN knowledge_receipts r ON r.node=a.id AND r.digest=a.digest AND r.status='published'
 WHERE a.project<>'' AND a.project<>$1 AND a.subject=ANY($2::text[]) AND a.state='active'
 AND a.body->>'kind'='procedure' LIMIT 129`,
    [project, keys],
  )
  const result = new Map<string, Fragment>()
  if (rows.length > 128) return result
  for (const key of new Set(keys)) {
    const all = rows.filter((r) => r.subject === key)
    if (!all.length || all.some((r) => !r.origin || !r.eligible)) continue
    const [first] = all
    const refs: string[] = first.refs
    if (roots ? refs.length < 1 || refs.length > 2 : refs.length !== 0) continue
    // Ambiguity across sources invalidates this proposal. Do not select by popularity.
    const signature = (r: typeof first) => JSON.stringify([step(r.body), r.refs])
    if (all.some((r) => signature(r) !== signature(first))) continue
    if (!all.some((a) => all.some((b) => a.project !== b.project && a.origin !== b.origin))) continue
    result.set(key, { action: step(first.body), refs, support: new Set(all.map((a) => a.project)).size })
  }
  return result
}

async function assemble(db: Store, project: string, keys: string[], given?: string[]) {
  const roots = await fragments(db, project, keys, true)
  const needed = [...new Set([...roots.values()].flatMap((r) => r.refs))]
  const out: KnowledgeResult['hypotheses'] = []
  if (!needed.length || needed.length > 8) return out
  const leaves = await fragments(db, project, needed, false)
  for (const { action, refs, support } of roots.values()) {
    if (action.condition && given && !given.includes(fold(action.condition))) continue
    const deps = refs.flatMap((key) => leaves.get(key) ?? [])
    if (
      deps.length !== refs.length ||
      deps.some((d) => d.action.condition && fold(d.action.condition) !== fold(action.condition))
    )
      continue
    out.push({
      status: 'hypothesis',
      assembled: true,
      ...action,
      steps: deps.map((d) => d.action),
      support: Math.min(support, ...deps.map((d) => d.support)),
    })
  }
  return out
}
