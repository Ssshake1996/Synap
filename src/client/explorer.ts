import { z } from 'zod'
import { activeTerms } from './concepts.js'
import { displayTerm, explainDetail } from '../shared/discovery.js'
import type { Personal } from './local.js'
import { claimSchema, fold, type Claim } from '../shared/claims.js'
import { describe, methodSchema, sha } from '../shared/method.js'
import type { Workflow } from './workflow.js'
import { compatible, contradicts, relatedRoles, usage, type Usage } from '../shared/usage.js'

const key = z.string().regex(/^[mcndf][0-9a-f]{64}$/)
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
const sourceSql = `WITH current AS (
 SELECT s.s FROM sessions s JOIN ownership w ON w.s=s.s
 WHERE s.private=0 AND w.library=(SELECT v FROM kv WHERE k='library')
), sources(id,s,created,body,kind,summary,state,upto,proof) AS (
 SELECT 'c'||q.digest,q.s,q.at,q.body,CASE json_extract(q.body,'$.kind')
 WHEN 'definition' THEN 'concept' WHEN 'procedure' THEN 'method' ELSE json_extract(q.body,'$.kind') END,
 '',q.state,NULL,NULL FROM qualified_queue q JOIN current x USING(s)
 WHERE q.library=(SELECT v FROM kv WHERE k='library') AND q.state IN ('published','exists','queued')
 UNION ALL
 SELECT 'n'||n.fingerprint,n.s,n.created,u.body,
 CASE WHEN json_extract(u.body,'$.negative')=1 THEN 'counterexample' WHEN u.body IS NOT NULL THEN 'usage'
 WHEN n.grade='declaration' THEN 'rule' ELSE n.grade END,
 n.summary,coalesce(q.state,'local'),u.upto,u.proof
 FROM learning_notes n JOIN current x USING(s)
 LEFT JOIN lead_queue q ON q.s=n.s AND q.fingerprint=n.fingerprint
 LEFT JOIN usage_origin u ON u.s=n.s AND u.fingerprint=n.fingerprint
 WHERE q.state IS NULL OR q.state IN ('published','exists','queued')
 UNION ALL
 SELECT 'f'||f.id,f.s,f.created,f.body,'flow',
 (SELECT group_concat(json_extract(e.value,'$.template'),' → ') FROM json_each(f.body,'$.steps') e),
 'local',f.upto,NULL FROM flows f JOIN current x USING(s)
 WHERE NOT EXISTS (SELECT 1 FROM flow_sources a WHERE a.s=f.s AND a.upto=f.upto AND a.id<>f.id)
 UNION ALL
 SELECT 'm'||i.hash,i.s,i.observed_ms,i.card,'method','',coalesce((
 SELECT o.state FROM outbox o JOIN destination d USING(request) WHERE o.kind='proposal' AND o.hash=i.hash
 AND o.s=i.s AND d.library=(SELECT v FROM kv WHERE k='library') ORDER BY o.created DESC LIMIT 1),'local'),NULL,NULL
 FROM issues i JOIN current x USING(s) WHERE i.blocked=0 AND i.card IS NOT NULL AND i.hash IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM banned b WHERE b.hash=i.hash)
`
const rank = `), records AS (SELECT *,row_number() OVER (PARTITION BY id ORDER BY created DESC,s) AS rn FROM sources) `
const personal = sourceSql + rank
const withConcepts =
  sourceSql +
  ` UNION ALL
 SELECT 'd'||concept,s,created,body,'concept',json_extract(body,'$.name'),state,seq,proof
 FROM (${activeTerms})
 ` +
  rank
const list =
  withConcepts +
  `, visible AS (SELECT * FROM records WHERE rn=1 AND (?='all' OR kind=? OR (?='structured' AND body IS NOT NULL))
 AND (?='' OR instr(synap_fold(CASE substr(id,1,1)
 WHEN 'c' THEN json_extract(body,'$.subject')||' '||json_extract(body,'$.project')||' '||
 json_extract(body,'$.version')||' '||json_extract(body,'$.predicate')||' '||json_extract(body,'$.value')||
 ' '||json_extract(body,'$.condition')||' '||json_extract(body,'$.related')
 WHEN 'm' THEN synap_method(body) ELSE summary END),synap_fold(?))>0)) `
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
function links(l: Personal, center: ReturnType<typeof entry>) {
  const result: Link[] = []
  if (center.flow || center.usage || center.discovery) {
    const neighbors = l.rows(
      withConcepts +
        ` SELECT DISTINCT b.* FROM records a
    JOIN flow_sources z ON a.s=z.s AND (('f'||z.id=a.id AND a.kind='flow') OR (a.kind<>'flow' AND z.upto=a.upto))
    JOIN records b ON b.s=z.s AND ((a.kind='flow' AND b.kind<>'flow' AND z.upto=b.upto) OR (a.kind<>'flow' AND b.id='f'||z.id))
    WHERE a.id=? AND a.rn=1 AND b.rn=1 ORDER BY b.created DESC LIMIT 4`,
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
  if (center.discovery || center.usage || center.id.startsWith('n')) {
    const origin = center.id.slice(1)
    const related = l.rows(
      withConcepts +
        `SELECT * FROM records WHERE rn=1 AND id IN
    (SELECT DISTINCT ${center.discovery ? "'n'||fingerprint" : "'d'||concept"} FROM (${activeTerms})
    WHERE ${center.discovery ? 'concept' : 'fingerprint'}=?)
    ORDER BY created DESC,id LIMIT 4`,
      origin,
    )
    for (const row of related) {
      const item = entry(row)
      result.push({
        id: item.id,
        title: item.title,
        kind: item.kind,
        relation: 'names',
        incoming: !center.discovery,
      })
    }
    if (center.discovery) {
      // A later definition is a navigation aid, never approval of an older check.
      const rows = l.rows(
        withConcepts +
          `SELECT * FROM records WHERE rn=1 AND id<>? AND kind='concept' AND
       ((substr(id,1,1)='c' AND json_extract(body,'$.project')='' AND json_extract(body,'$.version')='' AND json_extract(body,'$.condition')=''
          AND synap_fold(json_extract(body,'$.subject'))=synap_fold(?)) OR
        (substr(id,1,1)='d' AND synap_fold(json_extract(body,'$.name'))=synap_fold(?)
          AND (s=? OR json_extract(body,'$.local')=0) AND json_extract(body,'$.meaning') IS NOT NULL))
       ORDER BY created DESC LIMIT 2`,
        center.id,
        center.title,
        center.title,
        center.discovery.local
          ? (l.get(withConcepts + 'SELECT s FROM records WHERE rn=1 AND id=?', center.id)?.s ?? '')
          : '',
      )
      for (const row of rows)
        result.unshift({
          id: row.id,
          kind: row.kind,
          title: entry(row).title,
          relation: 'sameName',
          incoming: true,
        })
      return result.slice(0, 4)
    }
  }
  if (!center.claim && !center.usage) return result
  const c = center.claim,
    u = center.usage
  // Only explicit references, a shared term, or compatible checks with a
  // shared role can be explored. No joins by similarity or text co-occurrence.
  const candidates = l.rows(
    personal +
      `SELECT * FROM records WHERE rn=1 AND id<>? AND body IS NOT NULL AND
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
    if (edge) result.push({ id: other.id, kind: other.kind, title: other.title, ...edge })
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
export function explore(l: Personal, q: Query) {
  const size = 7
  const params = [q.filter, q.filter, q.filter, q.q.trim(), q.q.trim()]
  const hidden = l.value('private') === '1'
  const total = hidden ? 0 : l.get(list + 'SELECT count(*) n FROM visible', ...params).n
  const selectedPage =
    total && q.selected
      ? l.get(
          list +
            `SELECT idx FROM (SELECT id,row_number() OVER (ORDER BY created DESC,id)-1 idx FROM visible) WHERE id=?`,
          ...params,
          q.selected,
        )?.idx
      : undefined
  const page =
    selectedPage === undefined
      ? Math.max(0, Math.min(q.page, Math.ceil(total / size) - 1))
      : Math.floor(selectedPage / size)
  const records: Row[] = total
    ? l.rows(
        list + 'SELECT * FROM visible ORDER BY created DESC,id LIMIT ? OFFSET ?',
        ...params,
        size,
        page * size,
      )
    : []
  const items = records.map((r) => {
    const { id, title, kind, summary, created } = entry(r)
    return { id, title, kind, summary, created }
  })
  const focus = q.selected ? records.find((r) => r.id === q.selected) : records[0]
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
  return { items, total, size, page, detail: { ...d, pairs, links: links(l, d) }, hidden }
}
