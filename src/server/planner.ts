import { terms as facetTerms } from '../shared/learning.js'
import type { Store } from './storage.js'
import type { Semantics } from './embedding.js'
import { published, sha, type Published } from '../shared/method.js'
import {
  demand,
  goals,
  planSchema,
  portAction,
  verification,
  type Action,
  type Goal,
  type Plan,
  type Step,
} from '../shared/plan.js'
import { activeLinks } from './relations.js'

type Path = Plan['paths'][number]
type Window = { ports: number; edges: number; ttl: number }
const hold = (reason: Path['reason'], steps: Step[] = []): Path => ({ reason, steps })
function sketch(keys: string[]) {
  const v = Array(96).fill(0)
  for (const k of keys) v[parseInt(sha(k).slice(0, 6), 16) % 96]++
  return JSON.stringify(v)
}
const item = (r: any) => published.parse({ id: r.id, revision: r.rev, method: r.card })
function limited(m: Published, g: Goal) {
  return g.exclude.includes(m.method.problem) || m.method.preconditions.some((k) => g.missing.includes(k))
}
export class Planner {
  private totals = { plans: 0, hits: 0, holds: 0, changes: 0, semanticQueries: 0 }
  constructor(
    private store: Store,
    private embeddings: Semantics,
  ) {}
  stats() {
    return { ...this.totals }
  }
  private async stamp() {
    const [r] = await this.store.read(
      'SELECT epoch,cursor::float8 AS cursor,generation::float8 AS generation FROM synap_meta',
    )
    return verification.parse(r)
  }
  async current(raw: unknown) {
    const a = verification.parse(raw),
      b = await this.stamp()
    return a.epoch === b.epoch && a.cursor === b.cursor && a.generation === b.generation
  }
  // Internal evaluation modes deliberately do not appear on HTTP/MCP requests.
  async ranked(
    g: Goal,
    limit: number,
    grouped = false,
    mode: 'hybrid' | 'keyword' | 'structure' | 'semantic' | 'field' | 'shadow' = 'hybrid',
  ) {
    const facets = facetTerms(g.facets ?? {})
    const terms = [g.problem, ...facets, ...g.actions, ...(g.when ? [g.when] : [])]
    const vec = ['semantic', 'hybrid', 'shadow'].includes(mode) ? await this.embeddings.query(g) : null
    if (vec) this.totals.semanticQueries++
    // Rank inside each applicable action / precondition group. Do not take the
    // nearest N cards before testing the branch or checking for disagreement.
    const sql = `WITH filtered AS (
    SELECT m.id,m.rev,m.card,m.updated,
      CASE WHEN $2::text IS NULL THEN NULL ELSE (SELECT b->>'then' FROM jsonb_array_elements(m.card->'branches') b WHERE b->>'when'=$2 LIMIT 1) END AS action,
      (SELECT count(*) FROM unnest($3::text[]) t WHERE t=ANY(m.terms)) AS exact,
      (m.features <=> $4::vector) AS structural,
      CASE WHEN s.space=$5 AND s.rev=m.rev AND $6::vector IS NOT NULL AND vector_dims(s.embedding)=vector_dims($6::vector) THEN (s.embedding <=> $6::vector) END AS distance
    FROM methods m LEFT JOIN semantic s ON s.id=m.id
    WHERE m.state='active'
      AND (CASE WHEN cardinality($11::text[])>0 THEN m.terms @> $11::text[]
        WHEN $1='open' THEN m.terms && $12::text[]
        ELSE m.topic=$1 END)
      AND NOT m.topic=ANY($13::text[]) AND ($2::text IS NULL OR (m.card->'branches') @> jsonb_build_array(jsonb_build_object('when',$2::text)))
      AND NOT ((m.card->'preconditions') ?| $7::text[])),
  scored AS (SELECT *,CASE $10::text
    WHEN 'keyword' THEN exact::float8 WHEN 'structure' THEN COALESCE(1-structural,0)
    WHEN 'semantic' THEN COALESCE(1-distance,0) WHEN 'field' THEN 0
    WHEN 'shadow' THEN exact*4+COALESCE(1-structural,0)+COALESCE(2*(1-distance),0)
      +CASE WHEN action IS NOT NULL AND action=ANY($3::text[]) THEN 1 ELSE 0 END
      -0.1*jsonb_array_length(card->'preconditions')
    ELSE exact*4+COALESCE(1-structural,0)+COALESCE(2*(1-distance),0) END AS score FROM filtered),
  grouped AS (SELECT *,row_number() OVER(PARTITION BY action,card->'preconditions' ORDER BY score DESC,updated DESC,id) AS slot,
   count(*) OVER(PARTITION BY action,card->'preconditions') AS members FROM scored)
  SELECT * FROM grouped WHERE (NOT $8::boolean OR slot=1) ORDER BY score DESC,updated DESC,id LIMIT $9`
    return this.store.read(sql, [
      g.problem,
      g.when ?? null,
      terms,
      sketch(terms),
      this.embeddings.space,
      vec,
      g.missing,
      grouped,
      limit,
      mode,
      facets,
      g.actions,
      g.exclude,
    ])
  }
  private async root(g: Goal, window: Window): Promise<Path> {
    if (g.exclude.includes(g.problem)) return hold('unsupported')
    if (g.facets && (!g.facets.scope || !g.facets.factor || !g.facets.measure)) return hold('missing')
    const broad = !!g.facets || g.problem === 'open'
    const rows = await this.ranked(g, broad || g.when ? 33 : 1, !!g.when && !broad)
    if (broad && rows.length > 1) return hold('unresolved')
    if (broad && rows.length && rows[0].card.pattern && !g.facets?.scope) return hold('missing')
    if (!rows.length) return hold('missing')
    if (rows.length > 32) return hold('incomplete')
    const picks = new Map<string, Step>()
    for (const r of rows) {
      const m = item(r)
      const a = g.when ? portAction(m.method, g.when) : portAction(m.method, 'entry')
      if (!a || limited(m, g)) continue
      if (!picks.has(a))
        picks.set(a, { item: m, action: a, when: g.when, conditional: g.conditional, via: 'field' })
    }
    const list = [...picks.values()]
    if (!list.length) return hold('missing')
    if (list.length > 1) {
      if (rows.length !== 2 || rows.some((r) => Number(r.members) !== 1)) return hold('unresolved')
      const [a, b] = list
      const decisions = await this.store.read(
        `SELECT l.kind,l.id,l.rev,extract(epoch FROM l.expires-now())*1000 AS ttl` +
          activeLinks +
          `AND ((l.src=$1 AND l.dst=$2) OR (l.src=$2 AND l.dst=$1)) AND l.port=$3 AND l.kind IN ('parallel','conflicts') LIMIT 3`,
        [a.item.id, b.item.id, g.when],
      )
      if (decisions.some((r) => r.kind === 'conflicts')) return hold('conflict')
      if (decisions.length !== 1 || decisions[0].kind !== 'parallel') return hold('unresolved')
      window.ttl = Math.min(window.ttl, Number(decisions[0].ttl))
      return hold(
        'parallel',
        list.map((s) => ({
          ...s,
          via: 'parallel',
          link: { id: decisions[0].id, revision: decisions[0].rev },
        })),
      )
    }
    return hold(g.conditional ? 'conditional' : 'ready', [list[0]])
  }
  private async route(g: Goal, w: Window): Promise<Path> {
    const p = await this.explore(g, w)
    const f = g.follow
    if (!f) return p
    const [a, b] = p.steps
    if (
      !a ||
      !b ||
      !b.link ||
      a.item.id !== f.root.id ||
      a.item.revision !== f.root.revision ||
      b.item.id !== f.at.id ||
      b.item.revision !== f.at.revision ||
      b.link.id !== f.via.id ||
      b.link.revision !== f.via.revision ||
      b.when !== f.when ||
      b.conditional ||
      !['routes_to', 'verifies'].includes(b.via)
    )
      return hold('revoked')
    return p
  }
  private async explore(g: Goal, w: Window) {
    const path = await this.root(g, w)
    const steps = path.steps
    if (!steps.length || g.single || path.reason === 'parallel' || g.conditional) return path
    const seen = new Set(steps.map((s) => s.item.id))
    while (steps.length < 3) {
      const from = steps.at(-1)!,
        port = from.when ?? 'entry',
        need = demand(from.action)
      if (from.action === 'pause' || from.action === 'limit' || from.item.method.recovery) break
      const links = await this.store.read(
        `SELECT l.*,b.card,b.rev AS actual_rev,b.state AS status,
    l.expires>now() AS fresh,extract(epoch FROM l.expires-now())*1000 AS ttl
    FROM method_links l LEFT JOIN methods b ON b.id=l.dst
    WHERE l.src=$1 AND l.port=$2 AND l.kind IN('routes_to','verifies')
    ORDER BY l.updated DESC,l.id LIMIT 37`,
        [from.item.id, port],
      )
      w.edges += links.length
      if (w.edges > 36) return hold('budget', steps)
      // A newly nominated hypothesis has no effect on an already allowed generic contract.
      const governed = links.filter((l) => l.state !== 'proposed' || l.rev > 1)
      const approved = (l: any) =>
        l.state === 'active' && l.fresh && l.src_rev === from.item.revision && l.dst_rev === l.actual_rev
      const disabled = new Set(
        governed
          .filter(
            (l) =>
              !approved(l) &&
              !governed.some(
                (x) =>
                  x.dst === l.dst &&
                  x.scope === l.scope &&
                  x.kind === l.kind &&
                  approved(x) &&
                  x.src_rev >= l.src_rev &&
                  x.dst_rev >= l.dst_rev &&
                  (x.src_rev !== l.src_rev || x.dst_rev !== l.dst_rev),
              ),
          )
          .map((l) => l.dst),
      )
      const choices: Step[] = []
      const mixed = g.mixed && need === 'stages'
      for (const l of links) {
        if (
          !approved(l) ||
          disabled.has(l.dst) ||
          l.status !== 'active' ||
          (mixed && l.scope !== 'calibrated') ||
          (!mixed && l.scope === 'calibrated')
        )
          continue
        const dest = item({ id: l.dst, rev: l.dst_rev, card: l.card })
        if (limited(dest, g)) continue
        if (++w.ports > 24) return hold('budget', steps)
        w.ttl = Math.min(w.ttl, Number(l.ttl))
        choices.push({
          item: dest,
          action: portAction(dest.method, 'entry')!,
          conditional: l.scope === 'age' || dest.method.problem === 'cache',
          via: l.kind,
          link: { id: l.id, revision: l.rev },
        })
      }
      // The only v1 generic join is a timing exit to a stage measurement.
      // Once a specific pair has been reviewed, an invalid decision cannot
      // be bypassed through that join. A new approval must be explicit.
      if (
        !choices.length &&
        need === 'stages' &&
        !mixed &&
        !g.exclude.includes('slow') &&
        governed.length === 0
      ) {
        const options = await this.store.read(
          `SELECT id,rev,card FROM methods WHERE state='active' AND topic='slow' AND terms @> ARRAY['stages','clock']::text[]
       AND card->'steps' ? 'stages' AND NOT ((card->'preconditions') ?| $1::text[])
       ORDER BY jsonb_array_length(card->'preconditions'),id LIMIT 25`,
          [g.missing],
        )
        if ((w.ports += options.length) > 24) return hold('budget', steps)
        const dest = options
          .map(item)
          .find((x) => !seen.has(x.id) && x.method.preconditions.includes('clock') && !limited(x, g))
        if (dest) choices.push({ item: dest, action: 'stages', conditional: false, via: 'contract' })
      }
      if (!choices.length) {
        if (disabled.size) return hold('revoked', steps)
        if (mixed || links.some((x) => x.state === 'proposed')) return hold('requires-review', steps)
        if (need === 'stages' && !g.exclude.includes('slow')) return hold('missing', steps)
        if (port === 'entry' && steps.length === 2) {
          const outstanding = await this.store.read(
            "SELECT 1 FROM method_links WHERE src=$1 AND src_rev=$2 AND state='active' AND expires>now() AND port<>'entry' AND kind IN ('routes_to','verifies') LIMIT 1",
            [from.item.id, from.item.revision],
          )
          if (outstanding.length) return hold('awaiting-observation', steps)
        }
        break
      }
      if (choices.some((c) => c.action !== choices[0].action)) return hold('unresolved', steps)
      const next = choices.find((c) => !seen.has(c.item.id))
      if (!next) return hold('cycle', steps)
      if (steps.length === 1 && g.follow) {
        const f = g.follow,
          action = portAction(next.item.method, f.when)
        if (
          !action ||
          next.conditional ||
          !next.link ||
          next.item.id !== f.at.id ||
          next.item.revision !== f.at.revision ||
          next.link.id !== f.via.id ||
          next.link.revision !== f.via.revision
        )
          return hold('revoked')
        next.when = f.when
        next.action = action
      }
      steps.push(next)
      seen.add(next.item.id)
      if (next.conditional) return hold('conditional', steps)
    }
    return path
  }
  async resolve(raw: unknown): Promise<Plan> {
    const { goals: list } = goals.parse(raw)
    this.totals.plans++
    for (let attempt = 0; attempt < 2; attempt++) {
      const stamp = await this.stamp(),
        start = performance.now()
      const w: Window = { ports: 0, edges: 0, ttl: 30000 }
      const paths: Path[] = []
      for (const g of list) paths.push(await this.route(g, w))
      const ok = await this.current(stamp)
      const validFor = Math.floor(w.ttl - (performance.now() - start))
      if (!ok || validFor <= 0) {
        this.totals.changes++
        continue
      }
      // Keep independent roots first, and never show a suffix without its prefix.
      const kept = paths.map((p) => ({ ...p, steps: [] as Step[] })),
        keys = new Set<string>()
      for (let d = 0; d < 3; d++)
        for (const [i, p] of paths.entries()) {
          if (!p.steps[d] || kept[i].steps.length !== d || (p.reason === 'parallel' && d > 0)) continue
          const batch = p.reason === 'parallel' ? p.steps : [p.steps[d]]
          const ids = batch.map((s) =>
            [s.item.id, s.item.revision, s.when, s.action, s.conditional].join('/'),
          )
          if (new Set([...keys, ...ids]).size > 3) {
            kept[i].reason = 'budget'
            continue
          }
          ids.forEach((k) => keys.add(k))
          kept[i].steps.push(...batch)
        }
      if (keys.size) this.totals.hits++
      this.totals.holds += kept.filter(
        (p) => p.reason !== 'ready' && p.reason !== 'conditional' && p.reason !== 'parallel',
      ).length
      return planSchema.parse({ ...stamp, paths: kept, validFor, adviceOnly: true })
    }
    throw Error('plan changed')
  }
}
