import { Knowledge } from './knowledge.js'
import { Concepts } from './concepts.js'
import { terms, type Facet } from '../shared/learning.js'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, existsSync, openSync, closeSync, writeFileSync, fsyncSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import {
  canonical,
  methodTerms,
  dictVersion,
  fp,
  sha,
  problem,
  proposal,
  fingerprint,
  reason,
  methodSchema,
  type Method,
  type Problem,
  type Proposal,
} from '../shared/method.js'
import { Relations, activeLinks, invalidate, indexTerms, recordChange as change, note } from './relations.js'
import { Semantics, type Embedding } from './embedding.js'
import { requestGoal } from '../shared/plan.js'
import { Planner } from './planner.js'
import { openStore, type Store, type Sql } from './storage.js'

export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly tag: string,
  ) {
    super(tag)
  }
}
const banRow = z.strictObject({
  id: z.uuid(),
  problem,
  hashes: z.array(fingerprint).min(1),
  at: z.int().nonnegative().optional(),
})
type Ban = z.infer<typeof banRow>
export function features(m: Method) {
  return vectorFor(methodTerms(m))
}
function vectorFor(terms: string[]) {
  const f = Array(96).fill(0)
  for (const t of terms) f[parseInt(sha(t).slice(0, 6), 16) % f.length]++
  return JSON.stringify(f)
}
export function edges(id: string, m: Method) {
  const root = 'method:' + id
  return [
    ...(m.recovery?.ineffective ? [[root, 'failed_attempt', 'action:' + m.recovery.ineffective]] : []),
    ...terms(m.pattern ?? {}).map((t) => [root, 'facet', t]),
    [root, 'solves', 'problem:' + m.problem],
    [root, 'verified_by', 'verify:' + m.verify],
    [root, 'stop', 'stop:' + m.stop],
    ...m.preconditions.map((k) => [root, 'requires', 'condition:' + k]),
    ...m.steps.map((k, i) => [i ? 'action:' + m.steps[i - 1] : root, i ? 'next' : 'first', 'action:' + k]),
    ...m.branches.flatMap((b) => [
      [root, 'observes', 'if:' + b.when],
      ['if:' + b.when, 'then', 'action:' + b.then],
    ]),
  ]
}
async function rebuildEdges(q: Sql, id: string, rev: number, card: Method) {
  await indexTerms(q, id, card)
  await q('DELETE FROM edges WHERE owner=$1', [id])
  await q(
    'INSERT INTO edges(owner,rev,src,rel,dst) SELECT $1,$2,x->>0,x->>1,x->>2 FROM jsonb_array_elements($3) x ON CONFLICT DO NOTHING',
    [id, rev, JSON.stringify(edges(id, card))],
  )
}
async function log(q: Sql, event: string, id: string, rev: number, actor: string) {
  await q('INSERT INTO audit(event,target,rev,actor) VALUES($1,$2,$3,$4)', [event, id, rev, actor])
}
async function check(q: Sql, hashes: string[]) {
  const rows = await q(
    `SELECT DISTINCT ON(hash) hash,state FROM (
 SELECT hash,'banned' AS state,0 AS priority FROM bans WHERE hash=ANY($1::text[]) AND retry_ms > $2
 UNION ALL SELECT hash,'exists',1 FROM fingerprints WHERE hash=ANY($1::text[])
 UNION ALL SELECT hash,state,2 FROM inbox WHERE hash=ANY($1::text[]) AND (state IN ('pending','hold') OR (state='rejected' AND created > now()-interval '1 day'))
 ) d ORDER BY hash,priority`,
    [hashes, Date.now()],
  )
  return Object.fromEntries([...hashes.map((h) => [h, 'missing']), ...rows.map((r) => [r.hash, r.state])])
}
async function erase(q: Sql, b: Ban, actor: string) {
  const [old] = await q('SELECT rev,state FROM methods WHERE id=$1', [b.id])
  const historical = old?.state === 'deleted'
  const at =
    b.at ??
    Number(
      (
        await q(
          "SELECT (extract(epoch FROM created)*1000)::bigint AS at FROM audit WHERE target=$1 AND event='delete' ORDER BY n DESC LIMIT 1",
          [b.id],
        )
      )[0]?.at ?? Date.now(),
    )
  // A deletion is an event. Archive replay and duplicate submissions never advance strikes.
  if (
    !(
      await q(
        'INSERT INTO deletion_events(id,deleted_ms) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id',
        [b.id, at],
      )
    ).length
  )
    return
  if (!historical) await invalidate(q, b.id)
  await q(
    `INSERT INTO bans(hash,id,topic,strikes,retry_ms)
     SELECT h,$2,$3,1,$4::bigint+86400000 FROM (
       SELECT unnest($1::text[]) h UNION SELECT hash FROM fingerprints WHERE id=$2
       UNION SELECT hash FROM inbox WHERE base_id=$2 OR target=$2
       UNION SELECT hash FROM bans WHERE id=$2
     ) t ON CONFLICT(hash) DO UPDATE SET id=EXCLUDED.id,topic=EXCLUDED.topic,
     strikes=least(bans.strikes+1,31),
     retry_ms=$4::bigint+86400000::bigint*least(30,1<<least(5,bans.strikes))`,
    [b.hashes, b.id, b.problem, at],
  )
  await q('DELETE FROM fingerprints WHERE id=$1', [b.id])
  if (historical) return
  await q(
    "UPDATE inbox SET state='banned',card=NULL WHERE target=$1 OR base_id=$1 OR hash IN (SELECT hash FROM bans WHERE id=$1)",
    [b.id],
  )
  await q('UPDATE reports SET open=false WHERE id=$1', [b.id])
  const rev = (old?.rev || 0) + 1
  await q(
    "INSERT INTO methods(id,rev,state,topic) VALUES($1,$2,'deleted',$3) ON CONFLICT(id) DO UPDATE SET rev=$2,state='deleted',card=NULL,features=NULL,terms=NULL,updated=now()",
    [b.id, rev, b.problem],
  )
  await q('DELETE FROM edges WHERE owner=$1', [b.id])
  await q('DELETE FROM revisions WHERE id=$1', [b.id])
  await change(q, b.id, rev, 'delete', actor)
}

export class Catalog {
  readonly claims: Knowledge
  get concepts() {
    return new Concepts(this.store)
  }
  readonly relations: Relations
  readonly semantics: Semantics
  readonly planner: Planner
  private constructor(
    public readonly store: Store,
    private archive: string,
    embedding?: Embedding,
  ) {
    this.claims = new Knowledge(store, join(archive, '..', 'scoped-deletions.jsonl'), embedding)
    this.relations = new Relations(store)
    this.semantics = new Semantics(store, embedding)
    this.planner = new Planner(store, this.semantics)
  }
  static async open(
    root: string,
    url?: string,
    archiveDir = join(root, 'governance'),
    restoring = false,
    embedding?: Embedding,
  ) {
    mkdirSync(archiveDir, { recursive: true, mode: 0o700 })
    const path = join(archiveDir, 'permanent.jsonl')
    if (restoring && !existsSync(path)) throw Error('restoration requires the independent ban archive')
    const db = await openStore(root, url)
    try {
      if (!existsSync(path)) {
        if ((await db.read('SELECT 1 FROM bans LIMIT 1')).length) throw Error('missing ban archive')
        writeFileSync(path, '', { mode: 0o600, flag: 'wx' })
      }
      const records = readFileSync(path, 'utf8')
        .split(/\r?\n/)
        .filter(Boolean)
        .map((s) => banRow.parse(JSON.parse(s)))
      await db.write(async (q) => {
        const known = new Set((await q('SELECT id FROM deletion_events')).map((r) => r.id))
        for (const b of records) {
          if (!known.has(b.id)) await erase(q, b, 'recovery')
          known.delete(b.id)
        }
        if (known.size || (await q('SELECT 1 FROM bans WHERE strikes=0 LIMIT 1')).length)
          throw Error('incomplete ban archive')
        if (restoring) await q('UPDATE synap_meta SET epoch=gen_random_uuid()')
      })
      for (;;) {
        const batch = await db.read(
          "SELECT id,card FROM methods WHERE terms IS NULL AND state<>'deleted' LIMIT 256",
        )
        if (!batch.length) break
        await db.write(async (q) => {
          for (const row of batch) await indexTerms(q, row.id, row.card)
        })
      }
      const catalog = new Catalog(db, path, embedding)
      await catalog.claims.recover(restoring)
      await catalog.drainLegacy()
      return catalog
    } catch (e) {
      await db.close()
      throw e
    }
  }
  async bootstrap() {
    const [row] = await this.store.read(
      'SELECT team_id AS "teamId",epoch,cursor,generation::float8 AS generation FROM synap_meta',
    )
    const cursor = Number(row.cursor)
    return {
      ...row,
      catalogCursor: await this.concepts.cursor(),
      cursor,
      dictVersion,
      protocol: 2,
      timedBans: true,
      scopedKnowledge: true,
      idleLeads: true,
      implicitUsage: true,
      conceptChecks: true,
      teamNetwork: true,
      workflows: true,
      directPublication: true,
    }
  }
  async feed(epoch?: string, after?: number, limit = 128, cold = after === undefined, timed = false) {
    const { epoch: now, cursor } = await this.bootstrap()
    if (epoch !== undefined && (now !== epoch || Number(after) > cursor))
      throw new Refused(409, 'new_snapshot')
    // A cold install can skip old publications, never invalidations.
    // Advance over an empty historical range without transferring its bodies.
    const decorate = async (rows: any[]) => {
      if (timed) {
        const hashes = rows.flatMap((r) => r.banned)
        const deadlines = new Map(
          (hashes.length
            ? await this.store.read('SELECT hash,retry_ms FROM bans WHERE hash=ANY($1::text[])', [hashes])
            : []
          ).map((r) => [r.hash, Number(r.retry_ms)]),
        )
        for (const r of rows)
          if (r.kind === 'delete')
            r.retryAt = Object.fromEntries(r.banned.map((h: string) => [h, deadlines.get(h) ?? 0]))
      }
      return rows
    }
    let start = after ?? 0
    const tail = Math.max(0, cursor - 512)
    if (cold && start < tail) {
      const rows = await this.store.read(
        `SELECT c.n::float8 AS n,m.id,m.rev AS revision,c.kind,NULL AS method,
          ARRAY(SELECT hash FROM bans WHERE id=c.id) AS banned
          FROM changes c JOIN methods m ON m.id=c.id AND m.rev=c.rev
          WHERE c.kind='delete' AND c.n>$1 AND c.n<=$2 ORDER BY c.n LIMIT $3`,
        [start, tail, limit + 1],
      )
      if (rows.length) {
        const through = rows.length > limit ? rows[limit - 1].n : tail
        return { epoch: now, through, more: true, changes: await decorate(rows.slice(0, limit)) }
      }
      start = tail
    }
    const through = Math.min(cursor, start + limit)
    const rows = await this.store.read(
      `SELECT c.n::float8 AS n,m.id,m.rev AS revision,c.kind,CASE WHEN c.kind='publish' THEN m.card END AS method,
   CASE WHEN c.kind='delete' THEN ARRAY(SELECT hash FROM bans WHERE id=c.id) ELSE ARRAY[]::text[] END AS banned
   FROM changes c JOIN methods m ON m.id=c.id AND m.rev=c.rev WHERE c.n>$1 AND c.n<=$2 ORDER BY c.n`,
      [start, through],
    )
    return { epoch: now, through, more: through < cursor, changes: await decorate(rows) }
  }
  check(hashes: string[]) {
    return check(this.store.read, hashes)
  }
  // Inbound proposals may contribute a new method. Only the local operator or
  // the server-side evolution worker can replace an existing revision.
  async submit(input: Proposal, installation: string, actor: 'client' | 'operator' | 'model' = 'client') {
    const p = proposal.parse(input)
    const card = canonical(p.method),
      hash = fp(card),
      digest = sha(JSON.stringify([hash, p.base]))
    return this.store.write(async (q) => {
      const [prev] = await q('SELECT state,digest,target FROM inbox WHERE request=$1', [p.requestId])
      if (prev && prev.digest !== digest) throw new Refused(409, 'id_mismatch')
      if (prev)
        return {
          state: prev.state,
          accepted: ['published', 'merged'].includes(prev.state),
          target: prev.target,
        }
      if (p.base && actor === 'client') return { state: 'stale', accepted: false }
      const known = (await check(q, [hash]))[hash]
      if (known !== 'missing') return { state: known, accepted: false }
      const [prior] = await q('SELECT retry_ms FROM bans WHERE hash=$1', [hash])
      if (
        prior &&
        (!p.verifiedAt || p.verifiedAt < Number(prior.retry_ms) || p.verifiedAt > Date.now() + 60000)
      )
        return { state: 'stale', accepted: false }
      const [row] = await q(
        `INSERT INTO inbox(request,installation,digest,hash,topic,base_id,base_rev,card,state)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending') RETURNING *`,
        [
          p.requestId,
          installation,
          digest,
          hash,
          card.problem,
          p.base?.id ?? null,
          p.base?.revision ?? null,
          JSON.stringify(card),
        ],
      )
      return this.publish(q, row, actor)
    })
  }

  private async publish(q: Sql, r: any, actor: string) {
    const mark = async (state: string, target: string | null = null) => {
      await q('UPDATE inbox SET state=$2,target=$3,card=NULL WHERE request=$1', [r.request, state, target])
      await log(q, state, target || r.request, 0, actor)
      return { state, target, accepted: ['published', 'merged'].includes(state) }
    }
    const parsed = methodSchema.safeParse(r.card)
    if (!parsed.success || r.hash !== fp(parsed.data) || parsed.data.problem !== r.topic)
      return mark('rejected')
    const card = canonical(parsed.data)
    if ((await check(q, [r.hash]))[r.hash] === 'banned') return mark('banned')
    const [base] = r.base_id ? await q('SELECT * FROM methods WHERE id=$1', [r.base_id]) : []
    if (r.base_id && (!base || base.rev !== r.base_rev || base.state !== 'active' || base.topic !== r.topic))
      return mark('stale')
    const [mapped] = await q('SELECT id FROM fingerprints WHERE hash=$1', [r.hash])
    if (mapped) return mark('merged', mapped.id)
    if (base) await invalidate(q, base.id)
    const id = base?.id || randomUUID(),
      rev = (base?.rev || 0) + 1
    await q(
      `INSERT INTO methods(id,rev,topic,card,state,features) VALUES($1,$2,$3,$4,'active',$5::vector)
   ON CONFLICT(id) DO UPDATE SET rev=$2,card=$4,features=$5::vector,updated=now(),explore_at=now(),review_at=now()+interval '7 days'`,
      [id, rev, r.topic, JSON.stringify(card), features(card)],
    )
    await q('INSERT INTO revisions(id,rev,card,actor) VALUES($1,$2,$3,$4)', [
      id,
      rev,
      JSON.stringify(card),
      actor,
    ])
    await q('UPDATE reports SET open=false WHERE id=$1 AND rev<$2', [id, rev])
    await rebuildEdges(q, id, rev, card)
    await q('INSERT INTO fingerprints(hash,id) VALUES($1,$2)', [r.hash, id])
    await change(q, id, rev, 'publish', actor)
    return mark('published', id)
  }

  private async drainLegacy() {
    // Older versions used a durable review queue. Validate each historical
    // payload again, without executing a member's proposed replacement.
    for (;;) {
      const n = await this.store.write(async (q) => {
        const rows = await q(
          "SELECT * FROM inbox WHERE state IN ('pending','hold') ORDER BY created,request LIMIT 64",
        )
        for (const row of rows) {
          const [ban] = await q('SELECT retry_ms FROM bans WHERE hash=$1', [row.hash])
          if (ban && Number(ban.retry_ms) > new Date(row.created).getTime()) {
            await q("UPDATE inbox SET state='banned',card=NULL WHERE request=$1", [row.request])
            continue
          }
          if (row.base_id) {
            const [parent] = await q(
              "SELECT 1 FROM methods WHERE id=$1 AND rev=$2 AND topic=$3 AND state='active'",
              [row.base_id, row.base_rev, row.topic],
            )
            if (parent) {
              await q('UPDATE inbox SET base_id=NULL,base_rev=NULL WHERE request=$1', [row.request])
              row.base_id = null
            }
          }
          await this.publish(q, row, 'migration')
        }
        return rows.length
      })
      if (n < 64) return
    }
  }
  async status(ids: string[], requests: string[]) {
    return {
      active: ids.length
        ? await this.store.read(
            "SELECT id,rev AS revision FROM methods WHERE state='active' AND id=ANY($1::uuid[])",
            [ids],
          )
        : [],
      receipts: requests.length
        ? await this.store.read('SELECT request,state,target FROM inbox WHERE request=ANY($1::uuid[])', [
            requests,
          ])
        : [],
    }
  }
  async search(topic: Problem, limit = 5, actions: string[] = [], facets?: Facet) {
    if (topic === 'open' && !actions.length && !terms(facets ?? {}).length) return []
    const g = requestGoal.parse({ problem: topic, actions, facets })
    const rows = await this.planner.ranked(g, limit)
    return rows.map((r) => ({ id: r.id, revision: r.rev, method: methodSchema.parse(r.card) }))
  }
  async get(id: string, rev?: number) {
    const [r] = await this.store.read(
      "SELECT id,rev AS revision,card AS method FROM methods WHERE state='active' AND id=$1",
      [id],
    )
    if (!r || (rev !== undefined && r.revision !== rev)) return null
    return r
  }
  async related(id: string) {
    const [ref] = await this.store.read(
      "SELECT rev,topic,features::text AS vec,card->'pattern' AS pattern FROM methods WHERE id=$1 AND state='active'",
      [id],
    )
    if (!ref) return { graph: [], alternatives: [] }
    const graph = await this.store.read(
      "SELECT src,rel,dst FROM edges JOIN methods m ON m.id=owner AND m.rev=edges.rev WHERE owner=$1 AND m.state='active' ORDER BY src,rel,dst",
      [id],
    )
    const alternatives = await this.store.read(
      `SELECT id,rev AS revision,card AS method FROM methods
  WHERE topic=$1 AND state='active' AND id<>$2 AND ($4::text IS NULL OR card->'pattern'->>'scope'=$4 AND card->'pattern'->>'measure'=$5) ORDER BY features <=> $3::vector LIMIT 6`,
      [ref.topic, id, ref.vec, ref.pattern?.scope ?? null, ref.pattern?.measure ?? null],
    )
    const links = await this.store.read(
      'SELECT l.id,l.rev,l.kind,l.port,l.scope,l.dst,l.dst_rev' +
        activeLinks +
        'AND l.src=$1 ORDER BY l.id LIMIT 24',
      [id],
    )
    if (!(await this.get(id, ref.rev))) return { graph: [], alternatives: [], links: [] }
    return { graph, alternatives, links }
  }
  async report(id: string, rev: number, why: z.infer<typeof reason>) {
    return this.store.write(async (q) => {
      if (!(await q("SELECT 1 FROM methods WHERE id=$1 AND state='active' AND rev=$2", [id, rev])).length)
        return { state: 'stale' }
      const inserted = await q(
        'INSERT INTO reports(id,rev,reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
        [id, rev, reason.parse(why)],
      )
      if (inserted.length) {
        await note(q, 'report_' + why, id, rev, 'client')
        if (why !== 'missing_condition') await invalidate(q, id)
      }
      if (inserted.length)
        await q('UPDATE methods SET review_at=least(review_at,now()) WHERE id=$1 AND rev=$2', [id, rev])
      return { state: 'reported' }
    })
  }
  async govern(
    id: string,
    action: 'keep' | 'hide' | 'delete',
    expectedRevision: number,
    actor: 'operator' | 'model' = 'operator',
  ) {
    if (actor === 'model' && action !== 'hide') throw Error('not allowed')
    return this.store.write(async (q) => {
      const [m] = await q('SELECT * FROM methods WHERE id=$1', [id])
      if (!m || m.state === 'deleted' || m.rev !== expectedRevision) throw new Refused(409, 'stale')
      if (action === 'keep' && (await q('SELECT 1 FROM quarantine WHERE id=$1', [id])).length)
        throw new Refused(409, 'invalid_dependency')
      if (action === 'delete') {
        const b: Ban = {
          id,
          problem: m.topic,
          at: Date.now(),
          hashes: (
            await q(
              'SELECT hash FROM fingerprints WHERE id=$1 UNION SELECT hash FROM inbox WHERE base_id=$1',
              [id],
            )
          ).map((r) => r.hash),
        }
        const file = openSync(this.archive, 'a', 0o600)
        try {
          writeFileSync(file, JSON.stringify(banRow.parse(b)) + '\n')
          fsyncSync(file)
        } finally {
          closeSync(file)
        }
        await erase(q, b, 'operator')
      } else {
        await q('UPDATE reports SET open=false WHERE id=$1', [id])
        const state = action === 'keep' ? 'active' : 'hidden'
        if (m.state === state) {
          await log(q, action, id, m.rev, 'operator')
          return
        }
        await invalidate(q, id)
        await q('UPDATE methods SET rev=rev+1,state=$2,updated=now() WHERE id=$1', [id, state])
        await q('UPDATE edges SET rev=rev+1 WHERE owner=$1', [id])
        await q('INSERT INTO revisions(id,rev,card,actor) VALUES($1,$2,$3,$4)', [
          id,
          m.rev + 1,
          JSON.stringify(m.card),
          actor,
        ])
        await change(q, id, m.rev + 1, state === 'active' ? 'publish' : 'hide', actor)
      }
    })
  }
  async restore(id: string, expected: number, from: number) {
    return this.store.write(async (q) => {
      const [m] = await q("SELECT * FROM methods WHERE id=$1 AND state<>'deleted' AND rev=$2", [id, expected])
      const [r] = await q('SELECT card FROM revisions WHERE id=$1 AND rev=$2', [id, from])
      if (!m || !r || from >= expected || (await q('SELECT 1 FROM quarantine WHERE id=$1', [id])).length)
        throw new Refused(409, 'stale')
      const card = methodSchema.parse(r.card)
      if ((await check(q, [fp(card)]))[fp(card)] === 'banned') throw new Refused(409, 'banned')
      await invalidate(q, id)
      const rev = expected + 1
      await q(
        "UPDATE methods SET rev=$2,state='active',card=$3,features=$4::vector,updated=now(),explore_at=now(),review_at=now()+interval '7 days' WHERE id=$1",
        [id, rev, JSON.stringify(card), features(card)],
      )
      await q('UPDATE reports SET open=false WHERE id=$1', [id])
      await q("INSERT INTO revisions(id,rev,card,actor) VALUES($1,$2,$3,'operator')", [
        id,
        rev,
        JSON.stringify(card),
      ])
      await rebuildEdges(q, id, rev, card)
      await log(q, 'restore_from_' + from, id, rev, 'operator')
      await change(q, id, rev, 'publish', 'operator')
      return rev
    })
  }
  async history(id: string) {
    return this.store.read(
      'SELECT rev,actor,created,card FROM revisions WHERE id=$1 ORDER BY rev DESC LIMIT 50',
      [id],
    )
  }
  async stats() {
    return {
      planning: this.planner.stats(),
      cooling: Number(
        (await this.store.read('SELECT count(*) AS n FROM bans WHERE retry_ms>$1', [Date.now()]))[0].n,
      ),
      semantic: await this.semantics.stats(),
      relations: await this.store.read('SELECT state,count(*) AS total FROM method_links GROUP BY state'),
      methods: await this.store.read('SELECT state,count(*) AS total FROM methods GROUP BY state'),
      reviews: await this.store.read(
        "SELECT count(*) AS due FROM methods WHERE state='active' AND review_at<=now()",
      ),
      inbox: await this.store.read('SELECT state,count(*) AS total FROM inbox GROUP BY state'),
      governance: await this.store.read(
        'SELECT event,count(*) AS total FROM audit GROUP BY event ORDER BY total DESC LIMIT 40',
      ),
    }
  }
  async queue() {
    return {
      links: await this.relations.list(true),
      active: await this.store.read(
        "SELECT id,rev,card FROM methods WHERE state='active' ORDER BY updated DESC,id LIMIT 60",
      ),
      hidden: await this.store.read(
        "SELECT id,rev,card FROM methods WHERE state='hidden' ORDER BY updated LIMIT 50",
      ),
      pending: await this.store.read(
        "SELECT request,state,base_id,base_rev,card,attempts FROM inbox WHERE state IN ('pending','hold') ORDER BY created LIMIT 50",
      ),
      reports: await this.store.read('SELECT * FROM reports WHERE open ORDER BY created LIMIT 50'),
      latest: await this.store.read('SELECT * FROM audit ORDER BY n DESC LIMIT 20'),
    }
  }
}
