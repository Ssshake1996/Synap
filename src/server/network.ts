import type { Catalog } from './catalog.js'
import { activeLinks } from './relations.js'
import { fold, partitionSenses, type Claim, type Suggestion, type SenseLink } from '../shared/claims.js'
import { displayTerm } from '../shared/discovery.js'
import { describe, sha, type Method } from '../shared/method.js'
import {
  networkQuery,
  type NetworkView,
  type NetworkQuery,
  type GraphRecord,
  type GraphNode,
  type GraphEdge,
} from '../shared/network.js'
import { senseNames } from './senses.js'

// A projection of public revisions, independent of DSH. A spelling, role
// or check is a navigation key only, never an execution or reasoning edge.
type Item = { id: string; rev: number; body: Claim | Suggestion }
type Definition = Item & { body: Claim }
type Review = SenseLink['result']
const hash = (s: string) => sha(s).slice(0, 32)
const ref = (
  row: { id: string; rev: number },
  text: string,
  pending: boolean,
  scope?: string,
): GraphRecord => ({ id: row.id, rev: row.rev, text, pending, scope })
const declared = (x: Definition) =>
  ref(
    x,
    [x.body.subject, x.body.predicate, x.body.value].join(' '),
    false,
    [x.body.project, x.body.version, x.body.condition].filter(Boolean).join(' · '),
  )
const perPage = 120
type EdgeKind = GraphEdge['kind']
class Projection {
  nodes = new Map<string, GraphNode>()
  adjacent = new Map<string, GraphEdge[]>()
  edges = new Set<string>()
  linkCount = 0
  ambiguous = new Map<string, string>()
  keys = new Map<string, string>()
  definitions = new Map<string, Definition[]>()
  reviews = new Map<string, Review>()
  reviewed = new Map<string, Review>()
  ordered: GraphNode[] = []
  private node(kind: GraphNode['kind'], key: string, title: string, record?: GraphRecord) {
    const id = hash(kind + '\0' + key)
    let n = this.nodes.get(id)
    if (!n) {
      n = { id, kind, title, count: 0, degree: 0, records: [] }
      this.nodes.set(id, n)
      this.adjacent.set(id, [])
    }
    if (record && !n.records.some((r) => r.id === record.id)) {
      if (n.records.length < 6) n.records.push(record)
      n.count++
    }
    return n
  }
  private edge(a: string | undefined, b: string | undefined, kind: EdgeKind, pending = false) {
    if (!a || !b || a === b) return
    const key = a + b + kind
    if (this.edges.has(key)) return
    this.edges.add(key)
    const e = { from: a, to: b, kind, pending }
    this.adjacent.get(a)!.push(e)
    this.adjacent.get(b)!.push(e)
  }
  private term(s: string) {
    const key = fold(s)
    return this.node('concept', key, displayTerm(key) !== key ? displayTerm(key) : s)
  }
  ingest(row: Item) {
    const { body: c, id } = row
    if ('kind' in c) {
      if (c.kind === 'definition') {
        const name = fold(c.subject),
          items = this.definitions.get(name) ?? []
        items.push(row as Definition)
        this.definitions.set(name, items)
        return
      }
      const n = this.node(
        c.kind === 'procedure' ? 'method' : c.kind,
        id,
        c.predicate + ' ' + c.value,
        declared(row as Definition),
      )
      this.keys.set(id, n.id)
      this.edge(this.term(c.subject).id, n.id, 'mentions')
      return
    }
    const u = c.usage
    const record = ref(row, c.summary, true)
    const n = this.node(
      u?.negative ? 'counterexample' : u ? 'usage' : c.grade === 'method' ? 'method' : 'hypothesis',
      id,
      u?.detail?.operation ?? (u ? [u.role, u.action, u.peer].join(' ') : c.summary),
      record,
    )
    this.keys.set(id, n.id)
    if (!u) return
    const names = senseNames(c)
    for (const name of names) this.edge(this.term(name).id, n.id, 'names', true)
    for (const [role, kind] of [
      [u.role, 'role'],
      [u.peer, 'target'],
    ] as const) {
      if (!names.includes(fold(role)))
        this.edge(n.id, this.node('role', fold(role), role, record).id, kind, true)
    }
    const check = u.detail?.verify ?? u.check
    const v = this.node('check', fold(check), check, record)
    this.edge(n.id, v.id, 'check', true)
    if (u.workflow) {
      const steps = u.workflow.steps.map((x) => x.op).join(' → ')
      const flow = this.node('flow', id, steps, record)
      flow.workflow = u.workflow
      this.edge(n.id, flow.id, 'flow', true)
      this.edge(flow.id, v.id, 'check', true)
    }
  }
  method(row: { id: string; rev: number; card: Method }) {
    const m = describe(row.card)
    const r = ref(
      row,
      [m.title, ...m.requires, ...m.steps, ...m.branches, m.verify, m.stop].join(' · '),
      false,
    )
    const n = this.node('method', row.id, m.title, r)
    this.keys.set(row.id, n.id)
    this.edge(n.id, this.node('check', fold(m.verify), m.verify, r).id, 'check')
  }
  review(r: { name: string; a: string; b: string; result: Review }) {
    this.reviews.set([r.name, r.a, r.b].join('\0'), r.result)
    for (const id of [r.a, r.b]) {
      const k = r.name + '\0' + id
      if (!this.reviewed.has(k) || r.result === 'same') this.reviewed.set(k, r.result)
    }
  }
  meanings() {
    for (const [name, items] of this.definitions) {
      const term = this.term(items[0].body.subject)
      const groups = partitionSenses(
        items,
        (x, y) => this.reviews.get(name + '\0' + [x.id, y.id].sort().join('\0')) === 'same',
      )
      const scope = (c: Claim) => JSON.stringify([fold(c.project), fold(c.version)])
      const scopes = new Map<string, number>()
      for (const [x] of groups) scopes.set(scope(x.body), (scopes.get(scope(x.body)) ?? 0) + 1)
      for (const group of groups) {
        const anchor = group[0]
        const single = groups.length === 1
        const label = this.reviewed.get(name + '\0' + anchor.id)
        const status = group.length > 1 ? 'same' : label === 'same' ? 'uncertain' : label
        for (const item of group) {
          const sense = single
            ? this.node('concept', name, term.title, declared(item))
            : this.node('meaning', anchor.id, anchor.body.value, declared(item))
          sense.review = status
          this.keys.set(item.id, sense.id)
          if (scopes.get(scope(item.body))! > 1) this.ambiguous.set(item.id, term.id)
          if (!single) this.edge(term.id, sense.id, 'meaning', !status || status === 'uncertain')
        }
      }
    }
    for (const [key, result] of this.reviews) {
      const [, a, b] = key.split('\0')
      const x = this.nodes.get(this.keys.get(a)!),
        y = this.nodes.get(this.keys.get(b)!)
      if (!x || !y) continue
      for (const n of [x, y])
        if (n.kind === 'usage' || n.kind === 'counterexample') {
          if (!n.review || result === 'same') n.review = result
        }
      if (result === 'same' && (x.kind === 'usage' || y.kind === 'usage')) this.edge(x.id, y.id, 'same', true)
    }
  }
  connect(a: string, b: string, kind: EdgeKind, pending: boolean) {
    // A same-scope name reference cannot select one of several readings.
    if (kind === 'refers' && this.ambiguous.has(b)) {
      this.edge(this.keys.get(a), this.ambiguous.get(b), 'mentions', true)
      return
    }
    this.edge(this.keys.get(a), this.keys.get(b), kind, pending)
  }
  finish() {
    for (const n of this.nodes.values()) n.degree = this.adjacent.get(n.id)!.length
    // Keep components together. Sorting only by degree discards most of
    // the links between high-degree hubs and the checks that connect them.
    const seen = new Set<string>()
    const queue: GraphNode[] = []
    const visit = (n: GraphNode) => {
      if (!seen.has(n.id)) {
        queue.push(n)
        seen.add(n.id)
      }
    }
    for (const n of [...this.nodes.values()].sort(
      (a, b) => b.degree - a.degree || a.id.localeCompare(b.id),
    )) {
      visit(n)
      for (let i = this.ordered.length; i < queue.length; i++) {
        const item = queue[i]
        this.ordered.push(item)
        for (const e of this.adjacent.get(item.id)!)
          visit(this.nodes.get(e.from === item.id ? e.to : e.from)!)
      }
    }
    this.linkCount = this.edges.size
    this.keys.clear()
    this.definitions.clear()
    this.reviews.clear()
    this.reviewed.clear()
    this.edges.clear()
    this.ambiguous.clear()
    return this
  }
  view(q: NetworkQuery, stamp: string, team: string): NetworkView {
    const focus = q.focus && this.nodes.get(q.focus)
    const term = fold(q.q ?? '')
    const hits = term
      ? this.ordered
          .filter((n) => fold(n.title).includes(term) || n.records.some((r) => fold(r.text).includes(term)))
          .sort((a, b) => Number(fold(b.title) === term) - Number(fold(a.title) === term))
      : this.ordered
    const neighbors = focus ? this.adjacent.get(focus.id)! : []
    const size = focus ? perPage - 1 : term ? 20 : perPage
    const matches = focus ? neighbors.length : hits.length
    const pages = Math.max(1, Math.ceil(matches / size)),
      page = Math.min(q.page ?? 0, pages - 1)
    const chosen = new Set<string>(),
      edges = new Set<GraphEdge>()
    const add = (id: string) => {
      if (chosen.size < perPage) chosen.add(id)
    }
    if (focus) {
      add(focus.id)
      for (const e of neighbors.slice(page * size, (page + 1) * size)) {
        add(e.from)
        add(e.to)
        edges.add(e)
      }
    } else if (!q.focus) {
      for (const n of hits.slice(page * size, (page + 1) * size)) add(n.id)
    }
    // Expand at most two hops. Keep the requested neighborhood intact even
    // when a dense component has more edges than the display budget.
    if (focus || term)
      for (let depth = 0; depth < 2 && chosen.size < perPage; depth++) {
        for (const id of [...chosen]) {
          if (focus && focus.id === id) continue
          for (const e of this.adjacent.get(id)!) {
            if (chosen.size >= perPage || edges.size >= 420) break
            add(e.from)
            add(e.to)
            edges.add(e)
          }
        }
      }
    for (const id of chosen) {
      for (const e of this.adjacent.get(id)!) {
        if (edges.size >= 420) break
        if (chosen.has(e.from) && chosen.has(e.to)) edges.add(e)
      }
    }
    return {
      team,
      stamp,
      stale: !!q.focus && !focus,
      total: this.nodes.size,
      links: this.linkCount,
      matches,
      focus: chosen.values().next().value,
      page,
      pages,
      nodes: [...chosen].map((id) => this.nodes.get(id)!),
      edges: [...edges],
    }
  }
}

export class TeamNetwork {
  private cache?: { stamp: string; data: Promise<Projection> }
  constructor(private db: Catalog) {}
  private async version() {
    const [clock] = await this.db.store.read(`SELECT epoch,team_id AS team,cursor,generation,
   (SELECT max(seq) FROM knowledge) AS seq,
   (SELECT min(expires)::text FROM method_links WHERE state='active' AND expires>now()) expiry
   FROM synap_meta`)
    return { team: clock.team as string, stamp: hash(JSON.stringify(clock)) }
  }
  async view(raw: unknown): Promise<NetworkView> {
    const q = networkQuery.parse(raw)
    for (let attempt = 0; attempt < 2; attempt++) {
      const { stamp, team } = await this.version()
      if (this.cache?.stamp !== stamp) {
        const data = this.build()
        this.cache = { stamp, data }
        data.catch(() => {
          if (this.cache?.data === data) this.cache = undefined
        })
      }
      const snapshot = await this.cache.data
      if ((await this.version()).stamp === stamp) return snapshot.view(q, stamp, team)
    }
    throw Error('team graph changed during projection')
  }
  private async build() {
    const run = this.db.store.read
    const g = new Projection()
    // Batch the bodies separately. Cached nodes contain only bounded public
    // summaries and team revision references, never receipts or raw events.
    for (const table of ['knowledge', 'methods']) {
      let cursor = '00000000-0000-0000-0000-000000000000'
      for (;;) {
        const rows = await run(
          (table === 'knowledge'
            ? "SELECT id,rev,body FROM knowledge WHERE state IN ('active','pending')"
            : "SELECT id,rev,card FROM methods WHERE state='active'") + ' AND id>$1 ORDER BY id LIMIT 512',
          [cursor],
        )
        for (const r of rows) table === 'knowledge' ? g.ingest(r) : g.method(r)
        if (rows.length < 512) break
        cursor = rows.at(-1).id
      }
    }
    for (const r of await run(`SELECT r.name,r.a,r.b,r.result FROM sense_reviews r
    JOIN knowledge a ON a.id=r.a AND a.rev=r.ar AND a.state IN ('active','pending')
    JOIN knowledge b ON b.id=r.b AND b.rev=r.br AND b.state IN ('active','pending')
    WHERE r.result IN ('same','distinct','uncertain','split') AND r.name=ANY(a.senses) AND r.name=ANY(b.senses)
    ORDER BY r.checked DESC`))
      g.review(r)
    g.meanings()
    for (const r of await run(`SELECT l.src,l.dst FROM knowledge_links l
    JOIN knowledge a ON a.id=l.src AND a.rev=l.src_rev AND a.state='active'
    JOIN knowledge b ON b.id=l.dst AND b.rev=l.dst_rev AND b.state='active'`))
      g.connect(r.src, r.dst, 'refers', false)
    for (const r of await run(`SELECT e.a,e.b,e.kind FROM usage_edges e
    JOIN knowledge a ON a.id=e.a AND a.rev=e.ar AND a.state='pending'
    JOIN knowledge b ON b.id=e.b AND b.rev=e.br AND b.state IN ('pending','active')`))
      g.connect(r.a, r.b, r.kind, true)
    let last = '00000000-0000-0000-0000-000000000000'
    for (;;) {
      const chunk = await run(
        'SELECT l.id,l.src,l.dst,l.kind' + activeLinks + ' AND l.id>$1 ORDER BY l.id LIMIT 4096',
        [last],
      )
      for (const r of chunk) g.connect(r.src, r.dst, r.kind, false)
      if (chunk.length < 4096) break
      last = chunk.at(-1).id
    }
    return g.finish()
  }
}
