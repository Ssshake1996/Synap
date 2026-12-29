import { z } from 'zod'
import { publicSymbol } from '../shared/discovery.js'
import { sha } from '../shared/method.js'
import type { Personal } from './local.js'
import { messageText } from './observe.js'
import type { Trace } from './tools.js'

const value = z.string().min(1).max(192)
const scoped = z.object({ protocol: z.literal('synap.objects/1'), namespace: value, collection: value })
const snapshot = scoped.extend({
  revision: z.int().nonnegative(),
  complete: z.literal(true),
  records: z.array(z.object({ uid: value, generation: value, name: value })).max(128),
})
export type Snapshot = { space: string; revision: number; rows: { name: string; id: string }[] }
export type Shape = { columns: string[]; rows: string[][]; coverage: 'partial' | 'snapshot'; bound?: boolean }
export type Projection = {
  clauses?: string[][]
  hidden: Map<string, string>
  snapshots: Snapshot[]
  blocked: Set<string>
}
const tag = (...args: unknown[]) => sha(JSON.stringify(args))
// No inferred field, ID suffix or common spelling is an identity contract.
function parse(v: any) {
  if (typeof v !== 'string') return v
  try {
    return JSON.parse(v)
  } catch {
    return undefined
  }
}
export function shapeOf(
  start: any,
  end: any,
  trace: Trace,
  identified: boolean,
  p: Projection,
  token: (s: string) => string,
) {
  const msg = end?.message
  if (
    trace.host !== 'ok' ||
    trace.uncertain ||
    msg?.isError !== false ||
    !['query', 'readback'].includes(trace.operation)
  )
    return
  const result = parse(messageText(msg)),
    args = parse(start?.arguments)
  if (
    !result ||
    typeof result !== 'object' ||
    result.fromCache ||
    result.cached ||
    result.truncated ||
    result.replayed ||
    result.error ||
    result.ok === false ||
    result.success === false
  )
    return
  const request = scoped.safeParse(args),
    reply = snapshot.safeParse(result)
  let coverage: Shape['coverage'] = 'partial'
  if (
    request.success &&
    reply.success &&
    !result.hasMore &&
    !result.nextToken &&
    !result.next &&
    !args.page &&
    !args.filter &&
    request.data.collection === reply.data.collection &&
    request.data.namespace === reply.data.namespace
  ) {
    const { collection, namespace, revision, records } = reply.data
    const space = tag(start.name, namespace, collection)
    const rows = records.map((r) => ({ name: tag(r.name), id: tag(space, r.uid, r.generation) }))
    for (const row of records) for (const s of [row.uid, row.name, row.generation]) p.blocked.add(s)
    if (
      new Set(rows.map((r) => r.name)).size === rows.length &&
      new Set(rows.map((r) => r.id)).size === rows.length
    ) {
      p.snapshots.push({ space, revision, rows })
      coverage = 'snapshot'
    }
  }
  const data = [result.records, result.items, result.rows, result].find(Array.isArray)
  if (!data?.length) {
    const target = args?.id ?? args?.targetId ?? args?.key
    if (!identified || typeof target !== 'string' || !target) return
    const slot = token(target)
    return slot ? { columns: ['target'], rows: [[slot]], coverage, bound: true } : undefined
  }
  const rows = data.slice(0, 4)
  if (rows.some((v: any) => !v || typeof v !== 'object' || Array.isArray(v))) return
  const cols = Object.keys(rows[0])
    .filter((k) =>
      rows.every(
        (r: any) => Object.hasOwn(r, k) && typeof r[k] === 'string' && r[k].length > 0 && r[k].length <= 96,
      ),
    )
    .slice(0, 4)
  if (!cols.length) return
  const labels = new Set([
    'name',
    'id',
    'target',
    'group',
    'role',
    'type',
    'kind',
    'version',
    'status',
    'resource',
    'owner',
    'uid',
    'generation',
    'source',
    'member',
    'scope',
  ])
  const body = {
    columns: cols.map((k) =>
      labels.has(k)
        ? k
        : publicSymbol.safeParse(k.toLowerCase()).success
          ? k.toLowerCase()
          : token('field:' + k),
    ),
    rows: rows.map((r: any) => cols.map((k) => token(r[k]))),
    coverage: coverage === 'snapshot' && data.length > rows.length ? ('partial' as const) : coverage,
  }
  if (body.rows.flat().some((k: string) => !k) || body.columns.some((k) => !k)) return
  return body
}
export function initObjects(l: Personal) {
  l.db.exec(`CREATE TABLE IF NOT EXISTS object_epoch(
 space TEXT PRIMARY KEY,revision INTEGER NOT NULL,content TEXT NOT NULL,blocked INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS alias_interval(
 space TEXT,name TEXT, since INTEGER,id TEXT,until_rev INTEGER,
 PRIMARY KEY(space,name,since));
 CREATE INDEX IF NOT EXISTS alias_object ON alias_interval(space,id,since);
 CREATE TABLE IF NOT EXISTS usage_origin(s TEXT NOT NULL,fingerprint TEXT NOT NULL,upto INTEGER NOT NULL,proof TEXT NOT NULL,
 body TEXT NOT NULL,PRIMARY KEY(s,fingerprint),FOREIGN KEY(s,fingerprint) REFERENCES learning_notes(s,fingerprint) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS usage_turn ON usage_origin(s,upto);
 CREATE TABLE IF NOT EXISTS role_mention(s TEXT REFERENCES sessions(s) ON DELETE CASCADE,seq INTEGER,position INTEGER,
 spelling TEXT,assignment TEXT,object_id TEXT,PRIMARY KEY(s,seq,position));
 CREATE INDEX IF NOT EXISTS role_object ON role_mention(object_id);
 CREATE INDEX IF NOT EXISTS role_name ON role_mention(s,spelling);
 CREATE TABLE IF NOT EXISTS usage_correction(request TEXT PRIMARY KEY,library TEXT NOT NULL);
 `)
}
export function updateObjects(l: Personal, items: Snapshot[]) {
  for (const { space, revision, rows } of items) {
    const prior = l.get('SELECT * FROM object_epoch WHERE space=?', space)
    const content = tag(...[...rows].sort((a, b) => a.name.localeCompare(b.name)))
    if (prior && revision <= prior.revision) {
      if (revision === prior.revision && content !== prior.content)
        l.run('UPDATE object_epoch SET blocked=1 WHERE space=?', space)
      continue
    }
    l.run('INSERT OR REPLACE INTO object_epoch VALUES(?,?,?,0)', space, revision, content)
    const incoming = new Map(rows.map((x) => [x.name, x.id]))
    for (const old of l.rows(
      'SELECT name,id FROM alias_interval WHERE space=? AND until_rev IS NULL',
      space,
    )) {
      if (incoming.get(old.name) === old.id) incoming.delete(old.name)
      else
        l.run(
          'UPDATE alias_interval SET until_rev=? WHERE space=? AND name=? AND until_rev IS NULL',
          revision,
          space,
          old.name,
        )
    }
    for (const [name, id] of incoming)
      l.run('INSERT INTO alias_interval VALUES(?,?,?,?,NULL)', space, name, revision, id)
  }
}
export function localIdentity(l: Personal, space: string, name: string, revision: number) {
  return l.get(
    `SELECT id FROM alias_interval JOIN object_epoch USING(space) WHERE space=? AND name=? AND blocked=0 AND revision>=? AND since<=? AND (until_rev IS NULL OR until_rev>?)`,
    space,
    tag(name),
    revision,
    revision,
    revision,
  )?.id as string | undefined
}
export function compareObjects(a?: string, b?: string) {
  return !a || !b ? 'unknown' : a === b ? 'same' : 'different'
}
// Only a single explicit snapshot may disambiguate a free-text mention.
// Compare against the last confirmed live binding, never a similar name.
export function positions(l: Personal, p: Projection) {
  const refs = new Map<string, string>()
  const observations: { slot: string; prior: 'same' | 'different' | 'unknown'; former?: string }[] = []
  if (p.snapshots.length !== 1) return { refs, observations }
  const { space, rows, revision } = p.snapshots[0]
  const old = l.get('SELECT * FROM object_epoch WHERE space=?', space)
  if (old && (old.blocked || revision <= old.revision)) return { refs, observations }
  for (const [name, slot] of p.hidden) {
    const now = rows.find((row) => row.name === tag(name))
    if (!now) continue
    refs.set(slot, now.id)
    const previous = old && localIdentity(l, space, name, old.revision)
    const prior = compareObjects(previous, now.id)
    const former =
      old &&
      l.get('SELECT name FROM alias_interval WHERE space=? AND id=? AND until_rev IS NULL', space, now.id)
    const earlier = former && [...p.hidden].find(([word]) => tag(word) === former.name)?.[1]
    if (prior !== 'unknown' || earlier)
      observations.push({ slot, prior, ...(earlier && earlier !== slot ? { former: earlier } : {}) })
  }
  return { observations: observations.slice(0, 8), refs }
}
// Local, untrusted hints can choose a role to search. They never grant rights,
// identify an operational target or authorize reuse of a previous result.
export function roleHints(l: Personal, s: string, text: string) {
  const words = [...text.matchAll(/[\p{Script=Han}]+|[a-zA-Z0-9_.-]+/gu)].slice(0, 64).map((m) => tag(m[0]))
  if (!words.length) return []
  const hits = l.rows(
    `SELECT DISTINCT object_id,assignment FROM role_mention m JOIN ownership w USING(s)
 JOIN sessions x USING(s) WHERE w.library=? AND x.private=0 AND
 ((m.s=? AND m.object_id IS NULL AND m.spelling IN (SELECT value FROM json_each(?)))
 OR m.object_id IN (SELECT id FROM alias_interval JOIN object_epoch USING(space)
 WHERE blocked=0 AND until_rev IS NULL AND name IN (SELECT value FROM json_each(?))))
 LIMIT 12`,
    l.library,
    s,
    JSON.stringify(words),
    JSON.stringify(words),
  )
  if (new Set(hits.map((r) => r.object_id).filter(Boolean)).size > 1) return []
  return [...new Set<string>(hits.flatMap((x) => JSON.parse(x.assignment).map((a: any) => a.role)))].slice(
    0,
    4,
  )
}
