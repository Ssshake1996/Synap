import { z } from 'zod'
import { activeTerms } from './concepts.js'
import { displayTerm, explainDetail } from '../shared/discovery.js'
import type { Personal } from './local.js'
import { claimSchema, fold, type Claim } from '../shared/claims.js'
import { describe, methodSchema, sha } from '../shared/method.js'
import type { Workflow } from './workflow.js'
import { compatible, contradicts, relatedRoles, usage, type Usage } from '../shared/usage.js'

const key = z.string().regex(/^[mcndfg][0-9a-f]{64}$/)
export const libraryRequest = z.strictObject({
  op: z.literal('library'),
  q: z.string().max(100).default(''),
  filter: z
    .enum([
      'all',
      'structured',
      'concept',
      'usage',
      'method',
      'flow',
      'rule',
      'decision',
      'counterexample',
      'hypothesis',
    ])
    .default('all'),
  page: z.int().min(0).max(1000000).default(0),
  selected: key.optional(),
})
export const namesRequest = z.strictObject({ op: z.literal('localNames'), selected: key })
type Query = z.infer<typeof libraryRequest>
type Row = {
  origin?: string
  nav: string
  readings?: number
  id: string
  s: string
  created: number | null
  body: string
  kind: string
  summary: string
  state: string
  upto: number | null
  proof: string | null
}
// The explorer can only enumerate my own current sources. Neither a team cache
// hit nor an old delivery receipt authorizes showing a record in this library.
const current = `WITH current AS (
 SELECT s.s FROM sessions s JOIN ownership w ON w.s=s.s
 WHERE s.private=0 AND w.library=(SELECT v FROM kv WHERE k='library')
), sources(id,s,created,body,kind,summary,state,upto,proof,origin) AS (`
const statements = `
 SELECT 'c'||q.digest,q.s,q.at,q.body,CASE json_extract(q.body,'$.kind')
 WHEN 'definition' THEN 'concept' WHEN 'procedure' THEN 'method' ELSE json_extract(q.body,'$.kind') END,
 '',q.state,NULL,NULL,NULL FROM qualified_queue q JOIN current x USING(s)
 WHERE q.library=(SELECT v FROM kv WHERE k='library') AND q.state IN ('published','exists','queued')`
const sourceSql =
  current +
  statements +
  `
 UNION ALL
 SELECT 'n'||n.fingerprint,n.s,n.created,u.body,
 CASE WHEN json_extract(u.body,'$.negative')=1 THEN 'counterexample' WHEN u.body IS NOT NULL THEN 'usage'
 WHEN n.grade='declaration' THEN 'rule' ELSE n.grade END,
 n.summary,coalesce(q.state,'local'),u.upto,u.proof,NULL
 FROM learning_notes n JOIN current x USING(s)
 LEFT JOIN lead_queue q ON q.s=n.s AND q.fingerprint=n.fingerprint
 LEFT JOIN usage_origin u ON u.s=n.s AND u.fingerprint=n.fingerprint
 WHERE q.state IS NULL OR q.state IN ('published','exists','queued')
 UNION ALL
 SELECT 'f'||f.id,f.s,f.created,f.body,'flow',
 (SELECT group_concat(json_extract(e.value,'$.template'),' → ') FROM json_each(f.body,'$.steps') e),
 'local',f.upto,NULL,NULL FROM flows f JOIN current x USING(s)
 WHERE NOT EXISTS (SELECT 1 FROM flow_sources a WHERE a.s=f.s AND a.upto=f.upto AND a.id<>f.id)
 UNION ALL
 SELECT 'm'||i.hash,i.s,i.observed_ms,i.card,'method','',coalesce((
 SELECT o.state FROM outbox o JOIN destination d USING(request) WHERE o.kind='proposal' AND o.hash=i.hash
 AND o.s=i.s AND d.library=(SELECT v FROM kv WHERE k='library') ORDER BY o.created DESC LIMIT 1),'local'),NULL,NULL,NULL
 FROM issues i JOIN current x USING(s) WHERE i.blocked=0 AND i.card IS NOT NULL AND i.hash IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM banned b WHERE b.hash=i.hash)
`
const rank = `), records AS (SELECT *,
 CASE WHEN kind='concept' THEN synap_shelf((SELECT v FROM kv WHERE k='library'),
 coalesce(json_extract(body,'$.subject'),json_extract(body,'$.name'))) ELSE id END nav,
 row_number() OVER (PARTITION BY id ORDER BY created DESC,s,upto DESC) AS rn FROM sources) `
const personal = sourceSql + rank
const discovered = ` UNION ALL
 SELECT synap_reading(t.body,u.body),t.s,t.created,
 CASE WHEN u.body IS NULL THEN t.body ELSE json_set(t.body,'$.guard',json_extract(u.body,'$.guard'),
 '$.negative',json_extract(u.body,'$.negative')) END,
 'concept',json_extract(t.body,'$.name'),t.state,t.seq,t.proof,t.fingerprint
 FROM (${activeTerms}) t LEFT JOIN usage_origin u ON u.s=t.s AND u.fingerprint=t.fingerprint
 `
const withConcepts = sourceSql + discovered + rank
const oneName =
  current +
  statements +
  " AND json_extract(q.body,'$.kind')='definition' AND synap_term(json_extract(q.body,'$.subject'))=?" +
  discovered +
  ' WHERE t.term=?) SELECT * FROM sources ORDER BY created DESC,id,s,upto DESC'
// Search within every distinct reading before picking a preview. The outer
// window groups before counting and paging, including in the mixed list.
const list =
  withConcepts +
  `, choices AS (SELECT *,count(*) OVER(PARTITION BY nav) readings FROM records WHERE rn=1),
 matches AS (SELECT *,row_number() OVER(PARTITION BY nav ORDER BY created DESC,id) preview
 FROM choices WHERE (?='all' OR kind=? OR (?='structured' AND body IS NOT NULL))
 AND (?='' OR instr(synap_fold(CASE substr(id,1,1)
 WHEN 'c' THEN json_extract(body,'$.subject')||' '||json_extract(body,'$.project')||' '||
 json_extract(body,'$.version')||' '||json_extract(body,'$.predicate')||' '||json_extract(body,'$.value')||
 ' '||json_extract(body,'$.condition')||' '||json_extract(body,'$.related')
 WHEN 'd' THEN summary||' '||coalesce(json_extract(body,'$.meaning'),'')||' '||
 coalesce(json_extract(body,'$.detail.condition'),'')||' '||coalesce(json_extract(body,'$.detail.operation'),'')||
 ' '||coalesce(json_extract(body,'$.detail.verify'),'')||' '||coalesce(json_extract(body,'$.guard'),'')
 WHEN 'm' THEN synap_method(body) ELSE summary END),synap_fold(?))>0)),
 visible AS (SELECT *,count(*) OVER() total,row_number() OVER(ORDER BY created DESC,nav)-1 idx
 FROM matches WHERE preview=1),
 request(id,offset,size) AS (VALUES (?,?,?)),
 selected AS (SELECT coalesce((SELECT nav FROM records r WHERE r.id=request.id LIMIT 1),id) target,offset,size FROM request),
 location AS (SELECT target,size,cast(coalesce(
   (SELECT idx FROM visible WHERE nav=target),min((SELECT count(*) FROM visible)-1,offset)
 ) / size AS INTEGER) page FROM selected)
 SELECT * FROM visible,location WHERE idx BETWEEN page*size AND page*size+size-1 ORDER BY idx`
function entry(row: Row) {
  const flow: Workflow | undefined = row.id[0] === 'f' ? JSON.parse(row.body) : undefined
  const discovery = row.id[0] === 'd' ? JSON.parse(row.body) : undefined
  const claim = row.id[0] === 'c' ? claimSchema.parse(JSON.parse(row.body)) : undefined
  const method = row.id[0] === 'm' ? describe(methodSchema.parse(JSON.parse(row.body))) : undefined
  const use = row.id[0] === 'n' && row.body ? usage.parse(JSON.parse(row.body)) : undefined
  const term = use?.term && displayTerm(use.term)
  const title =
    (flow
      ? flow.steps
          .map((x) => x.template.split(/ --|\(/)[0])
          .filter((_, i) => i === 0 || i === flow.steps.length - 1)
          .join(' → ')
      : undefined) ??
    discovery?.name ??
    claim?.subject ??
    method?.title ??
    (use ? [term || use.role, use.action, use.peer].join(' ') : row.summary)
  return {
    id: row.id,
    title,
    kind: row.kind,
    created: row.created,
    state: discovery?.local ? 'local' : row.state,
    trust: method ? 'observed' : claim ? 'declared' : 'pending',
    source: sha(row.s).slice(0, 8),
    claim,
    method,
    flow,
    usage: use,
    discovery,
    term,
    summary: discovery
      ? (discovery.meaning ?? explainDetail(discovery.detail))
      : claim
        ? [claim.predicate, claim.value].join(' ')
        : method
          ? method.steps.join(' → ')
          : use?.check || row.summary,
  }
}
type Link = { id: string; kind: string; title: string; relation: string; incoming: boolean }
function relation(
  a: ReturnType<typeof entry>,
  b: ReturnType<typeof entry>,
): Omit<Link, 'id' | 'title' | 'kind'> | undefined {
  const m = a.claim,
    n = b.claim
  if (m && n && fold(m.project) === fold(n.project) && fold(m.version) === fold(n.version)) {
    if (m.related.some((x) => fold(x) === fold(n.subject))) return { relation: 'refers', incoming: false }
    if (n.related.some((x) => fold(x) === fold(m.subject))) return { relation: 'refers', incoming: true }
  }
  const u = a.usage,
    v = b.usage
  if (u && v && relatedRoles(u, v)) {
    if (contradicts(u, v)) return { relation: 'opposes', incoming: false }
    if (compatible(u, v)) return { relation: 'possible', incoming: false }
    if (compatible(v, u)) return { relation: 'possible', incoming: true }
  }
  const defines = (c?: Claim, x?: Usage) =>
    c?.kind === 'definition' &&
    !c.project &&
    !c.version &&
    !c.condition &&
    x?.term &&
    fold(c.subject) === fold(x.term)
  if (defines(m, v) || defines(n, u)) return { relation: 'names', incoming: !!n }
}
function links(l: Personal, center: ReturnType<typeof entry>, group?: ReturnType<typeof readings>): Link[] {
  const result: Link[] = []
  if (center.discovery && group) {
    // Match the exact session and occurrence of every surviving source of
    // this reading. Another action on the same subject is not its evidence.
    const evidence = JSON.stringify(group.evidence)
    const rows = l.rows(
      personal +
        `, origins AS (
      SELECT json_extract(value,'$[0]') s,json_extract(value,'$[1]') upto,json_extract(value,'$[2]') fingerprint
      FROM json_each(?)
    ), ids AS (
      SELECT 'n'||fingerprint id FROM origins UNION SELECT 'f'||f.id FROM flow_sources f JOIN origins USING(s,upto)
    )
    SELECT * FROM records WHERE rn=1 AND id IN (SELECT id FROM ids)
    ORDER BY kind='flow' DESC,created DESC,id LIMIT 4`,
      evidence,
    )
    return rows.map((row: Row) => ({
      id: row.id,
      title: entry(row).title,
      kind: row.kind,
      relation: row.kind === 'flow' ? 'FlowLink' : 'names',
      incoming: row.kind === 'flow',
    }))
  }
  if (center.flow || center.usage) {
    const neighbors = l.rows(
      withConcepts +
        ` SELECT * FROM (SELECT b.*,row_number() OVER(PARTITION BY b.nav ORDER BY b.created DESC,b.id) pos FROM records a
    JOIN flow_sources z ON a.s=z.s AND (('f'||z.id=a.id AND a.kind='flow') OR (a.kind<>'flow' AND z.upto=a.upto))
    JOIN records b ON b.s=z.s AND ((a.kind='flow' AND b.kind<>'flow' AND z.upto=b.upto) OR (a.kind<>'flow' AND b.id='f'||z.id))
    WHERE a.id=?) WHERE pos=1 ORDER BY created DESC,id LIMIT 4`,
      center.id,
    )
    for (const row of neighbors)
      result.push({
        id: row.id,
        title: entry(row).title,
        kind: row.kind,
        relation: 'FlowLink',
        incoming: !center.flow,
      })
    if (center.flow) return result
  }
  if (center.usage || center.id.startsWith('n')) {
    const related = l.rows(
      withConcepts +
        `SELECT * FROM (SELECT b.*,row_number() OVER(PARTITION BY b.nav ORDER BY b.created DESC,b.id) pos
        FROM records a JOIN records b ON b.s=a.s AND a.id='n'||b.origin
        WHERE a.id=?) WHERE pos=1 ORDER BY created DESC,id LIMIT 4`,
      center.id,
    )
    for (const row of related) {
      const item = entry(row)
      result.push({
        id: item.id,
        title: item.title,
        kind: item.kind,
        relation: 'names',
        incoming: true,
      })
    }
  }
  if (!center.claim && !center.usage) return result
  const c = center.claim,
    u = center.usage
  // Only explicit references, a shared term, or compatible checks with a
  // shared role can be explored. No joins by similarity or text co-occurrence.
  const candidates = l.rows(
    personal +
      `SELECT *,count(*) OVER(PARTITION BY nav) alternatives FROM records WHERE rn=1 AND id<>? AND body IS NOT NULL AND
 ((substr(id,1,1)='c' AND synap_fold(json_extract(body,'$.project'))=synap_fold(?)
 AND synap_fold(json_extract(body,'$.version'))=synap_fold(?) AND
 (synap_fold(json_extract(body,'$.subject')) IN (SELECT synap_fold(value) FROM json_each(?))
 OR EXISTS (SELECT 1 FROM json_each(body,'$.related') WHERE synap_fold(value)=synap_fold(?))))
 OR (substr(id,1,1)='n' AND (json_extract(body,'$.role') IN (?,?) OR json_extract(body,'$.peer') IN (?,?)
 OR synap_fold(coalesce(json_extract(body,'$.term'),''))=synap_fold(?))))
 ORDER BY created DESC,id LIMIT 64`,
    center.id,
    c?.project ?? '',
    c?.version ?? '',
    JSON.stringify(c?.related ?? (u?.term ? [u.term] : [])),
    c?.subject ?? '',
    u?.role ?? '',
    u?.peer ?? '',
    u?.role ?? '',
    u?.peer ?? '',
    c?.subject ?? u?.term ?? '',
  )
  for (const r of candidates) {
    const other = entry(r)
    const edge = relation(center, other)
    // Do not add another same-name node to a usage, or infer a
    // particular meaning from a bare name with conflicting definitions.
    if (!edge) continue
    if (edge.relation === 'names' && group && group.concept.meanings > 1) continue
    if (other.kind === 'concept' && r.alternatives > 1) continue
    if (edge.incoming && group?.ambiguousScope) continue
    if (
      other.kind === 'concept' &&
      result.some((x) => x.kind === 'concept' && fold(x.title) === fold(other.title))
    )
      continue
    result.push({ id: other.id, kind: other.kind, title: other.title, ...edge })
  }
  return result
    .sort((a, b) => Number(b.relation === 'opposes') - Number(a.relation === 'opposes'))
    .slice(0, 4)
}
export function localOrigin(l: Personal, id: string): Row | undefined {
  if (l.value('private') === '1' || !id.startsWith('n')) return
  return l.get(personal + 'SELECT * FROM records WHERE id=? AND rn=1 AND body IS NOT NULL', id)
}
export function localPairs(l: Personal, row: Row) {
  const u = usage.parse(JSON.parse(row.body))
  const mentions = l.rows(
    `SELECT position,spelling,assignment,object_id FROM role_mention WHERE s=? AND seq=? ORDER BY position LIMIT 80`,
    row.s,
    row.upto,
  )
  // Older assignments do not identify the originating usage. Never
  // attribute them to one of two actions involving the same roles.
  const unambiguous =
    !mentions.some((m) => JSON.parse(m.assignment).some((a: any) => !a.use)) ||
    l.get(
      `SELECT count(*) n FROM usage_origin WHERE s=? AND upto=?
      AND json_extract(body,'$.role')=? AND json_extract(body,'$.peer')=?`,
      row.s,
      row.upto,
      u.role,
      u.peer,
    ).n === 1
  const pairs: { from: string; to: string; confirmed: boolean }[] = []
  const seen = new Set<string>()
  for (const m of mentions) {
    for (const x of JSON.parse(m.assignment)) {
      if (x.side !== 'from' || x.role !== u.role || (x.use ? x.use !== row.id.slice(1) : !unambiguous))
        continue
      const target = mentions.find(
        (b) =>
          b.spelling === x.peer &&
          JSON.parse(b.assignment).some(
            (p: any) =>
              p.side === 'to' &&
              p.role === u.peer &&
              p.peer === m.spelling &&
              (p.use ? p.use === row.id.slice(1) : unambiguous),
          ),
      )
      if (!target || seen.has(m.spelling + target.spelling)) continue
      seen.add(m.spelling + target.spelling)
      pairs.push({ from: m.spelling, to: target.spelling, confirmed: !!m.object_id && !!target.object_id })
      if (pairs.length === 6) return pairs
    }
  }
  return pairs
}
// Keep local source counts distinct from the number of statements. A click
// targets the exact reading, so withdrawal can never silently switch a graph
// to another sense. Only one page of choices goes to the plugin.
function readings(l: Personal, preview: Row, active: string) {
  const term = fold(entry(preview).title)
  const rows: Row[] = l.rows(oneName, term, term)
  const sources = new Set<string>()
  const byId = new Map<string, { row: Row; sessions: Set<string> }>()
  for (const row of rows) {
    sources.add(row.s)
    if (!byId.has(row.id)) byId.set(row.id, { row, sessions: new Set() })
    byId.get(row.id)!.sessions.add(row.s)
  }
  const chosen = byId.get(active)
  if (!chosen) return
  const records = [...byId.values()]
  const declaration = entry(chosen.row).claim
  const ambiguousScope =
    declaration &&
    records.some(({ row }) => {
      if (row.id === active || !row.id.startsWith('c')) return false
      const other = JSON.parse(row.body)
      return (
        fold(declaration.project) === fold(other.project) && fold(declaration.version) === fold(other.version)
      )
    })
  const meanings = new Set<string>()
  let uses = 0
  for (const { row } of records) {
    const body = JSON.parse(row.body)
    if (body.value || body.meaning) meanings.add(body.value ?? body.meaning)
    if (body.detail) uses++
  }
  const size = 5
  const start = Math.floor(records.indexOf(chosen) / size) * size
  return {
    row: { ...chosen.row, nav: preview.nav },
    ambiguousScope,
    evidence: rows.filter((r) => r.id === active).map((r) => [r.s, r.upto, r.origin]),
    concept: {
      total: records.length,
      sources: sources.size,
      meanings: meanings.size,
      uses,
      active,
      start,
      previous: records[start - 1]?.row.id,
      next: records[start + size]?.row.id,
      sourceCount: chosen.sessions.size,
      sourceCodes: [...chosen.sessions].slice(0, 6).map((s) => sha(s).slice(0, 8)),
      variants: records.slice(start, start + size).map(({ row, sessions }) => {
        const { id, claim: c, discovery: d } = entry(row)
        return {
          id,
          sources: sessions.size,
          declared: !!c,
          source: sha(row.s).slice(0, 8),
          meaning: c?.value ?? d?.meaning,
          scope: [c?.project, c?.version, c?.condition ?? d?.detail?.condition].filter(Boolean).join(' · '),
          operation: d?.detail?.operation,
          verify: d?.detail?.verify,
          negative: !!d?.negative,
          guard: d?.guard,
        }
      }),
    },
  }
}

export function explore(l: Personal, q: Query) {
  const size = 7
  const params = [q.filter, q.filter, q.filter, q.q.trim(), q.q.trim()]
  const hidden = l.value('private') === '1'
  const records: (Row & { target: string; page: number; total: number })[] = hidden
    ? []
    : l.rows(list, ...params, q.selected ?? null, q.page * size, size)
  const { total = 0, page = 0, target } = records[0] ?? {}
  const items = records.map((r) => {
    const { title, kind, summary, created } = entry(r)
    return {
      id: r.nav,
      title,
      kind,
      summary,
      created,
      readings: r.kind === 'concept' ? r.readings : undefined,
    }
  })
  const preview = q.selected ? records.find((r) => r.nav === target) : records[0]
  const group =
    preview?.kind === 'concept'
      ? readings(l, preview, q.selected && q.selected !== target ? q.selected : preview.id)
      : undefined
  const focus = preview?.kind === 'concept' ? group?.row : preview
  if (!focus) return { items, total, size, page, detail: null, hidden }
  const d = entry(focus)
  const spellings = new Map<string, number>()
  function position(word: string) {
    if (!spellings.has(word)) spellings.set(word, spellings.size + 1)
    return spellings.get(word)!
  }
  const pairs = d.usage
    ? localPairs(l, focus).map(({ from, to, confirmed }) => ({
        from: position(from),
        to: position(to),
        confirmed,
      }))
    : []
  return {
    items,
    total,
    size,
    page,
    detail: { ...d, id: focus.nav, concept: group?.concept, pairs, links: links(l, d, group) },
    hidden,
  }
}
