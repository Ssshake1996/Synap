import { Exploration, exploreDDL, retireDependencies } from './explore.js'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import type { Sql, Store } from './storage.js'
import type { Embedding } from './embedding.js'
import { sha } from '../shared/method.js'
import {
  canonicalClaim,
  claimKey,
  claimSchema,
  describeClaim,
  fold,
  keywords,
  lexemes,
  querySchema,
  submission,
  slotOf,
  knowledgeResult,
  stampSchema,
  type Claim,
  type ClaimItem,
  type KnowledgeResult,
} from '../shared/claims.js'

export const knowledgeDDL = `
CREATE SEQUENCE IF NOT EXISTS knowledge_seq;
CREATE TABLE IF NOT EXISTS knowledge(
 id uuid PRIMARY KEY,rev int NOT NULL,seq bigint UNIQUE NOT NULL DEFAULT nextval('knowledge_seq'),
 project text NOT NULL, edition text NOT NULL, subject text NOT NULL,
 slot text NOT NULL,digest text UNIQUE NOT NULL,state text NOT NULL,source text NOT NULL,
 body jsonb,words text[] NOT NULL,refs text[] NOT NULL,space text,embedding vector);
CREATE INDEX IF NOT EXISTS knowledge_lookup ON knowledge(project,edition,subject);
CREATE INDEX IF NOT EXISTS knowledge_search ON knowledge USING gin(words) WHERE state='active';
CREATE INDEX IF NOT EXISTS knowledge_refs ON knowledge USING gin(refs) WHERE state='active';
CREATE INDEX IF NOT EXISTS knowledge_slot ON knowledge(slot,state);
CREATE TABLE IF NOT EXISTS knowledge_links(src uuid,src_rev int,dst uuid,dst_rev int,
 PRIMARY KEY(src,src_rev,dst,dst_rev));
CREATE INDEX IF NOT EXISTS knowledge_deps ON knowledge_links(dst,dst_rev);
CREATE TABLE IF NOT EXISTS knowledge_receipts(request uuid PRIMARY KEY,origin uuid,digest text,node uuid,status text);
CREATE INDEX IF NOT EXISTS knowledge_sources ON knowledge_receipts(node,digest) WHERE status='published';
CREATE INDEX IF NOT EXISTS knowledge_procedures ON knowledge(subject,project) WHERE state='active' AND body->>'kind'='procedure';
CREATE TABLE IF NOT EXISTS knowledge_history(id uuid,rev int,body jsonb,event text,at timestamptz DEFAULT now(),PRIMARY KEY(id,rev));
CREATE TABLE IF NOT EXISTS knowledge_retired(digest text PRIMARY KEY,strikes int NOT NULL,until_ms bigint NOT NULL);
CREATE TABLE IF NOT EXISTS knowledge_deletions(event uuid PRIMARY KEY);
${exploreDDL}
`
export const moderation = z.strictObject({
  id: z.uuid(),
  rev: z.int().positive(),
  action: z.enum(['keep', 'hide', 'delete', 'revise']),
  replacement: claimSchema.optional(),
})
const archiveRow = z.strictObject({
  event: z.uuid(),
  id: z.uuid(),
  at: z.int().positive(),
  digests: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1),
})
type Archived = z.infer<typeof archiveRow>
function terms(c: Claim) {
  return [
    fold(c.project),
    fold(c.version),
    fold(c.subject),
    slotOf(c),
    claimKey(c),
    JSON.stringify(c),
    lexemes(keywords(c)),
    c.related.map(fold),
  ]
}
// A link points to an exact pair of revisions. A parent must be revalidated
// after its child changes. Similarity never creates an edge.
async function connect(q: Sql, id: string, fresh: boolean) {
  await q(
    `INSERT INTO knowledge_links(src,src_rev,dst,dst_rev)
 SELECT a.id,a.rev,b.id,b.rev FROM knowledge a JOIN knowledge b
 ON a.project=b.project AND a.edition=b.edition AND a.refs @> ARRAY[b.subject]
 WHERE (a.id=$1 OR ($2 AND b.id=$1)) AND a.id<>b.id AND a.state='active' AND b.state='active'
 AND b.body->>'kind'<>'counterexample'
 ON CONFLICT DO NOTHING`,
    [id, fresh],
  )
}
// Propagate a new contradiction even if no previous item was edited. Removing
// the contradiction later must not restore cached endorsements or dependencies.
async function invalidateDisputed(q: Sql, c: Claim, id: string) {
  const conflicts = await q(
    `SELECT id FROM knowledge WHERE state='active' AND id<>$1
 AND project=$2 AND edition=$3 AND subject=$4 AND body->>'kind'<>'counterexample' AND
 (($5='counterexample' AND ($6='' OR lower(body->>'condition')=$6))
 OR (slot=$7 AND $5<>'procedure'))`,
    [id, fold(c.project), fold(c.version), fold(c.subject), c.kind, fold(c.condition), slotOf(c)],
  )
  for (const row of conflicts) await retireDependencies(q, row.id)
}
async function erase(q: Sql, row: Archived) {
  const written = await q(
    'INSERT INTO knowledge_deletions VALUES($1) ON CONFLICT DO NOTHING RETURNING event',
    [row.event],
  )
  if (!written.length) return
  for (const digest of row.digests) {
    const [prior] = await q('SELECT strikes FROM knowledge_retired WHERE digest=$1', [digest])
    const strikes = (prior?.strikes ?? 0) + 1
    const until = row.at + Math.min(90 * 86400000, 3600000 * 2 ** Math.min(12, strikes - 1))
    await q(
      `INSERT INTO knowledge_retired VALUES($1,$2,$3) ON CONFLICT(digest) DO UPDATE SET strikes=$2,until_ms=$3`,
      [digest, strikes, until],
    )
  }
  const rows = await q(
    `UPDATE knowledge SET rev=rev+1,seq=nextval('knowledge_seq'),state='deleted',body=NULL,
    project='',edition='',subject='',words='{}',refs='{}',embedding=NULL,space=NULL,digest=id::text
    WHERE (id=$1 OR digest=ANY($2::text[])) AND state<>'deleted' RETURNING id,rev`,
    [row.id, row.digests],
  )
  for (const r of rows) {
    await retireDependencies(q, r.id)
    await q('UPDATE knowledge_history SET body=NULL WHERE id=$1', [r.id])
    await q("INSERT INTO knowledge_history(id,rev,event) VALUES($1,$2,'delete')", [r.id, r.rev])
  }
}
export class Knowledge {
  readonly explore: Exploration
  constructor(
    private db: Store,
    private archive: string,
    private vectors?: Embedding,
  ) {
    this.explore = new Exploration(db)
  }
  async recover(restoring: boolean) {
    if (!existsSync(this.archive)) {
      if (
        (await this.db.read('SELECT 1 FROM knowledge_deletions LIMIT 1')).length ||
        (restoring && (await this.db.read('SELECT 1 FROM knowledge LIMIT 1')).length)
      )
        throw Error('missing knowledge deletion archive')
      writeFileSync(this.archive, '', { mode: 0o600, flag: 'wx' })
    }
    const entries = readFileSync(this.archive, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((s) => archiveRow.parse(JSON.parse(s)))
    await this.db.write(async (q) => {
      const known = new Set((await q('SELECT event FROM knowledge_deletions')).map((r) => r.event))
      for (const row of entries) if (!known.delete(row.event)) await erase(q, row)
      if (known.size) throw Error('incomplete knowledge deletion archive')
    })
  }
  async stamp() {
    const [s] = await this.db.read(
      'SELECT epoch,coalesce((SELECT max(seq) FROM knowledge),0)::float8 AS sequence FROM synap_meta',
    )
    return stampSchema.parse(s)
  }
  async changes(after: number) {
    const stamp = await this.stamp()
    const changes = await this.db.read(
      `SELECT id,rev,seq::float8 AS seq,CASE WHEN state='active' THEN body END AS claim FROM knowledge
   WHERE seq>$1 AND seq<=$2 ORDER BY seq LIMIT 128`,
      [after, stamp.sequence],
    )
    return { ...stamp, changes }
  }
  async submit(raw: unknown) {
    const a = submission.parse(raw),
      c = canonicalClaim(a.claim),
      digest = claimKey(c)
    return this.db.write(async (q) => {
      const [old] = await q('SELECT * FROM knowledge_receipts WHERE request=$1', [a.request])
      if (old) {
        if (old.origin !== a.origin || old.digest !== digest) return { status: 'invalid' }
        return { status: old.status, id: old.node }
      }
      const receipt = async (status: string, id: string | null) => {
        await q('INSERT INTO knowledge_receipts VALUES($1,$2,$3,$4,$5)', [
          a.request,
          a.origin,
          digest,
          id,
          status,
        ])
        return { status, id }
      }
      const [held] = await q('SELECT until_ms FROM knowledge_retired WHERE digest=$1', [digest])
      if (
        a.at > Date.now() + 60000 ||
        (held && (a.at <= Number(held.until_ms) || Date.now() <= Number(held.until_ms)))
      )
        return receipt('held', null)
      const [exists] = await q('SELECT id,state FROM knowledge WHERE digest=$1', [digest])
      if (exists) return receipt(exists.state === 'active' ? 'exists' : 'held', exists.id)
      const id = randomUUID()
      await q(
        `INSERT INTO knowledge(project,edition,subject,slot,digest,body,words,refs,id,rev,source,state)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,'declaration','active')`,
        [...terms(c), id],
      )
      await q("INSERT INTO knowledge_history(id,rev,body,event) VALUES($1,1,$2,'declare')", [
        id,
        JSON.stringify(c),
      ])
      await invalidateDisputed(q, c, id)
      await connect(q, id, true)
      return receipt('published', id)
    })
  }
  async govern(raw: unknown) {
    const { id, rev, action, replacement } = moderation.parse(raw)
    return this.db.write(async (q) => {
      const [old] = await q("SELECT * FROM knowledge WHERE id=$1 AND rev=$2 AND state<>'deleted'", [id, rev])
      if (!old) throw Error('stale knowledge revision')
      if (action === 'delete') {
        const history = await q('SELECT body FROM knowledge_history WHERE id=$1 AND body IS NOT NULL', [id])
        const row = archiveRow.parse({
          event: randomUUID(),
          at: Date.now(),
          id,
          digests: [...new Set(history.map((r) => claimKey(canonicalClaim(r.body))))],
        })
        appendFileSync(this.archive, JSON.stringify(row) + '\n', { flush: true, mode: 0o600 })
        await erase(q, row)
      } else {
        if ((action === 'revise') !== !!replacement) throw Error('replacement required only for revision')
        await retireDependencies(q, id)
        const c = canonicalClaim(replacement ?? old.body)
        if (
          old.project !== fold(c.project) ||
          old.edition !== fold(c.version) ||
          old.subject !== fold(c.subject)
        )
          throw Error('cannot move a claim')
        if (replacement && claimKey(c) !== old.digest) {
          if (
            (
              await q('SELECT 1 FROM knowledge_retired WHERE digest=$1 AND until_ms>$2', [
                claimKey(c),
                Date.now(),
              ])
            ).length
          )
            throw Error('retired content')
          await q(
            'INSERT INTO knowledge_retired VALUES($1,0,$2) ON CONFLICT(digest) DO UPDATE SET until_ms=greatest(knowledge_retired.until_ms,$2)',
            [old.digest, Date.now() + 3600000],
          )
        }
        await q(
          `UPDATE knowledge SET project=$1,edition=$2,subject=$3,slot=$4,digest=$5,body=$6,words=$7,refs=$8,
       state=$9,rev=rev+1,source=$10,embedding=NULL,space=NULL,seq=nextval('knowledge_seq') WHERE id=$11`,
          [...terms(c), action === 'hide' ? 'hidden' : 'active', replacement ? 'operator' : old.source, id],
        )
        await q('INSERT INTO knowledge_history(id,rev,body,event) VALUES($1,$2,$3,$4)', [
          id,
          rev + 1,
          JSON.stringify(c),
          action,
        ])
        if (action !== 'hide') {
          await invalidateDisputed(q, c, id)
          await connect(q, id, false)
        }
      }
      return { id, rev: rev + 1 }
    })
  }
  // Recompute on read. No derived knowledge is copied into the active graph.
  private async common(project: string, keys: string[]) {
    return this.db.read(
      `SELECT 'hypothesis' AS status,a.body->>'subject' AS subject,
    a.body->>'predicate' AS predicate,a.body->>'value' AS value,a.body->>'condition' AS condition,
    count(DISTINCT a.project)::int AS support
    FROM knowledge a JOIN knowledge_receipts r ON a.id=r.node AND a.digest=r.digest AND r.status='published'
    WHERE a.project<>$1 AND a.subject=ANY($2::text[]) AND a.state='active'
      AND a.body->>'kind'='procedure' AND cardinality(a.refs)=0
      AND NOT EXISTS (SELECT 1 FROM knowledge b WHERE b.state='active' AND b.subject=a.subject
        AND b.project=a.project AND b.edition=a.edition
        AND (b.body->>'kind'='counterexample' OR (b.slot=a.slot AND b.digest<>a.digest)))
    GROUP BY a.body->>'subject',a.body->>'predicate',a.body->>'value',a.body->>'condition'
    HAVING count(DISTINCT a.project)>=2 AND count(DISTINCT r.origin)>=2
    ORDER BY support DESC,subject,predicate,value,condition LIMIT 3`,
      [project, keys],
    )
  }
  async lookup(input: unknown, mode: 'flat' | 'graph' = 'graph'): Promise<KnowledgeResult> {
    const a = querySchema.parse(input),
      stamp = await this.stamp()
    const result = (
      state: KnowledgeResult['state'],
      items: ClaimItem[] = [],
      candidates: string[] = [],
      hypotheses: KnowledgeResult['hypotheses'] = [],
    ): KnowledgeResult =>
      knowledgeResult.parse({ ...stamp, state, items, candidates, hypotheses, adviceOnly: true })
    const given = a.given?.map(fold)
    const project = fold(a.project),
      version = fold(a.version),
      keys = a.terms.map(fold),
      words = lexemes(keys)
    let vec: string | null = null
    if (this.vectors) {
      try {
        vec = JSON.stringify((await this.vectors.encode([keys.join(' ')], AbortSignal.timeout(90)))[0])
      } catch {}
    }
    // Vector neighbours can find an entry. They cannot override scope, license a
    // conclusion or supply an edge. No unrelated project is an implicit fallback.
    const roots = await this.db.read(
      `WITH candidates AS (
     SELECT k.*,
       CASE WHEN subject=ANY($3::text[]) THEN 8 WHEN words && $3::text[] THEN 3 ELSE 0 END AS exact,
       cardinality(ARRAY(SELECT unnest(words) INTERSECT SELECT unnest($4::text[]))) AS hits,
       CASE WHEN space=$5 AND $6::vector IS NOT NULL THEN 1-(embedding <=> $6::vector) ELSE 0 END AS sim
     FROM knowledge k WHERE project=$1 AND edition=$2 AND state='active'
       AND ($7::text[] IS NULL OR body->>'condition'='' OR lower(body->>'condition')=ANY($7::text[]))
       AND (words && $4::text[] OR ($6::vector IS NOT NULL AND space=$5)))
     SELECT * FROM candidates WHERE exact>0 OR hits>=2 OR sim>0.75
     ORDER BY exact DESC,hits DESC,sim DESC,digest LIMIT 9`,
      [project, version, keys, words, this.vectors?.space ?? '', vec, given ?? null],
    )
    if (!roots[0]?.exact) {
      if (
        (
          await this.db.read(
            "SELECT 1 FROM knowledge WHERE project=$1 AND edition=$2 AND subject=ANY($3::text[]) AND state='stale' LIMIT 1",
            [project, version, keys],
          )
        ).length
      )
        return result('stale')
      const suggestions = mode === 'graph' ? await this.common(project, keys) : []
      const candidates = [...new Set<string>(roots.map((x) => x.body.subject))].slice(0, 3)
      const current = await this.stamp()
      if (current.epoch !== stamp.epoch || current.sequence !== stamp.sequence) return result('stale')
      return result(candidates.length ? 'insufficient' : 'unknown', [], candidates, suggestions)
    }
    let frontier = roots.filter((x) => x.exact === roots[0].exact)
    if (keys.some((k) => !frontier.some((x) => x.subject === k || (x.exact === 3 && x.words.includes(k)))))
      return result('insufficient')
    const paths = new Map<string, string[]>()
    const cyclic = (id: string, seen = new Set<string>()): boolean => {
      if (seen.has(id)) return true
      const next = new Set(seen).add(id)
      return !!paths.get(id)?.some((dest) => cyclic(dest, next))
    }
    const visited = new Set<string>(),
      out: ClaimItem[] = []
    for (let depth = 0; frontier.length; depth++) {
      if (depth > 2 || frontier.length > 8) return result('insufficient')
      const walk: any[] = []
      for (const node of frontier) {
        if (visited.has(node.id)) continue
        if (out.length >= 8) return result('insufficient')
        const [conflict] = await this.db.read(
          `SELECT 1 FROM knowledge WHERE state='active' AND project=$1 AND edition=$2 AND subject=$3
       AND ((body->>'kind'='counterexample' AND (body->>'condition'='' OR lower(body->>'condition')=lower($6)))
        OR (slot=$4 AND digest<>$5 AND body->>'kind'<>'procedure')) LIMIT 1`,
          [project, version, node.subject, node.slot, node.digest, node.body.condition],
        )
        if (conflict) return result('conflict')
        visited.add(node.id)
        out.push({ id: node.id, rev: node.rev, source: node.source, depth, claim: node.body })
        if (mode === 'flat' || !node.refs.length) continue
        const links = await this.db.read(
          `SELECT b.*,l.dst_rev FROM knowledge_links l JOIN knowledge b ON b.id=l.dst
       WHERE l.src=$1 AND l.src_rev=$2 AND (b.state<>'active' OR $3::text[] IS NULL OR b.body->>'condition'='' OR lower(b.body->>'condition')=ANY($3::text[])) ORDER BY b.digest LIMIT 9`,
          [node.id, node.rev, given ?? null],
        )
        if (links.length > 8 || links.some((x) => x.state !== 'active' || x.rev !== x.dst_rev))
          return result('stale')
        if (node.refs.some((target: string) => !links.some((x) => x.subject === target)))
          return result('insufficient')
        paths.set(
          node.id,
          links.map((x) => x.id),
        )
        if (cyclic(node.id)) return result('insufficient')
        for (const link of links) {
          if (!visited.has(link.id) && !walk.some((x) => x.id === link.id)) walk.push(link)
        }
      }
      frontier = walk.filter((x) => !visited.has(x.id))
    }
    const unconfirmed = out
      .filter(
        ({ claim: c }) =>
          (!project && c.kind !== 'procedure') || !!(c.condition && !given?.includes(fold(c.condition))),
      )
      .map((x) => x.id)
    const hints = mode === 'graph' ? await this.explore.hints(out) : {}
    if (unconfirmed.length) {
      delete hints.preferred
      delete hints.experiment
    }
    const current = await this.stamp()
    if (current.epoch !== stamp.epoch || current.sequence !== stamp.sequence) return result('stale')
    const response = knowledgeResult.parse({
      ...result('match', out),
      ...hints,
      ...(unconfirmed.length ? { unconfirmed } : {}),
    })
    return Buffer.byteLength(JSON.stringify(response)) <= 2800 ? response : result('insufficient')
  }
  async index(batch = 24) {
    if (!this.vectors) return 0
    const embedding = this.vectors
    const rows = await this.db.read(
      "SELECT id,rev,body FROM knowledge WHERE state='active' AND space IS DISTINCT FROM $1 ORDER BY seq LIMIT $2",
      [embedding.space, batch],
    )
    if (!rows.length) return 0
    const values = await embedding.encode(
      rows.map((r) => describeClaim(claimSchema.parse(r.body))),
      AbortSignal.timeout(15000),
    )
    return this.db.write(async (q) => {
      let n = 0
      for (const [i, r] of rows.entries())
        n += (
          await q(
            "UPDATE knowledge SET space=$1,embedding=$2::vector WHERE id=$3 AND rev=$4 AND state='active' RETURNING id",
            [embedding.space, JSON.stringify(values[i]), r.id, r.rev],
          )
        ).length
      return n
    })
  }
}
