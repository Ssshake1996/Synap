import { invalidDefinition } from '../shared/naming.js'
import { missingHandoff } from '../shared/usage.js'
import { LeadPatrol, leadDDL, editLead } from './leads.js'
import {
  MissingDefinition,
  connectUsage,
  chainOf,
  dependencies,
  invalidateUsage,
  retraction,
} from './usage.js'
import { ClaimPatrol } from './claim-patrol.js'
import { SensePatrol, senseDDL, indexOldSenses, senseNames, disputeSenses } from './senses.js'
import { transferable } from './transfer.js'
import { Exploration, exploreDDL, retireDependencies } from './explore.js'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { z } from 'zod'
import type { Sql, Store } from './storage.js'
import type { Embedding } from './embedding.js'
import { sha } from '../shared/method.js'
import {
  deniedName,
  partitionSenses,
  canonicalClaim,
  sendSuggestion,
  suggestion,
  suggestionKey,
  leadRefs,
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
${leadDDL}
${senseDDL}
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
CREATE INDEX IF NOT EXISTS knowledge_rule_pairs ON knowledge(project,edition,subject,id)
 WHERE state='active' AND body->>'kind' IN ('rule','decision');
 CREATE TABLE IF NOT EXISTS knowledge_reviews(a uuid,ar int,b uuid,br int,result text NOT NULL,checked timestamptz DEFAULT now(),PRIMARY KEY(a,ar,b,br));
 CREATE INDEX IF NOT EXISTS review_second ON knowledge_reviews(b,br) WHERE result IN ('conflict','uncertain');
 CREATE INDEX IF NOT EXISTS claim_review_time ON knowledge_reviews(checked);
 CREATE TABLE IF NOT EXISTS knowledge_deletions(event uuid PRIMARY KEY);
${exploreDDL}
`
export const moderation = z.strictObject({
  id: z.uuid(),
  rev: z.int().positive(),
  action: z.enum(['keep', 'hide', 'delete', 'revise']),
  replacement: claimSchema.optional(),
  lead: suggestion.optional(),
  requires: dependencies.optional(),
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
// Same-scope disagreements must suppress both direct use and incoming links.
// Name containment is only a reason to stop. It never merges or rewrites facts.
async function disputes(q: Sql, c: Claim, id: string) {
  const others = await q(
    `SELECT b.id,b.body,b.slot,b.digest,
   (SELECT r.result FROM knowledge_reviews r JOIN knowledge a ON a.id=$1
     WHERE r.result IN ('conflict','uncertain') AND
       ((r.a=a.id AND r.ar=a.rev AND r.b=b.id AND r.br=b.rev)
        OR (r.b=a.id AND r.br=a.rev AND r.a=b.id AND r.ar=b.rev))) AS blocked
    FROM knowledge b WHERE b.id<>$1 AND b.project=$2 AND b.edition=$3 AND b.subject=$4 AND b.state='active'`,
    [id, fold(c.project), fold(c.version), fold(c.subject)],
  )
  const slot = slotOf(c),
    key = claimKey(c)
  return others.filter((row) => {
    const b: Claim = row.body
    if (row.blocked) return true
    const left = fold(c.condition),
      right = fold(b.condition)
    if (c.kind === 'counterexample' || b.kind === 'counterexample')
      return c.kind === 'counterexample' ? !left || left === right : !right || right === left
    if (c.kind === 'procedure' || b.kind === 'procedure') return false
    if (row.slot === slot && row.digest !== key) return true
    if (
      c.kind !== b.kind ||
      c.kind === 'definition' ||
      (left && right && left !== right) ||
      fold(c.value) === fold(b.value)
    )
      return false
    const a = fold(c.predicate),
      p = fold(b.predicate)
    return a.includes(p) || p.includes(a)
  })
}
async function invalidateDisputed(q: Sql, c: Claim, id: string) {
  await disputeSenses(q, c)
  const conflicts = await disputes(q, c, id)
  for (const row of conflicts) {
    await retireDependencies(q, row.id)
    await invalidateUsage(q, row.id)
  }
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
    project='',edition='',subject='',words='{}',refs='{}',senses=NULL,embedding=NULL,space=NULL,digest=id::text
    WHERE (id=$1 OR digest=ANY($2::text[])) AND state<>'deleted' RETURNING id,rev`,
    [row.id, row.digests],
  )
  for (const r of rows) {
    await q('DELETE FROM sense_reviews WHERE a=$1 OR b=$1', [r.id])
    await invalidateUsage(q, r.id)
    await retireDependencies(q, r.id)
    await q('UPDATE knowledge_history SET body=NULL WHERE id=$1', [r.id])
    await q("INSERT INTO knowledge_history(id,rev,event) VALUES($1,$2,'delete')", [r.id, r.rev])
  }
}
export class Knowledge {
  readonly explore: Exploration
  readonly patrol: ClaimPatrol
  readonly senses: SensePatrol
  readonly leads: LeadPatrol
  constructor(
    private db: Store,
    private archive: string,
    private vectors?: Embedding,
  ) {
    this.explore = new Exploration(db)
    this.patrol = new ClaimPatrol(db)
    this.senses = new SensePatrol(db)
    this.leads = new LeadPatrol(db)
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
      // The archive is authoritative. Apply the new naming policy only to
      // surviving active definitions. Hide with lineage, never delete or rename.
      let after: string | null = null
      for (;;) {
        const batch: { id: string; rev: number; subject: string }[] = await q(
          `SELECT id,rev,subject FROM knowledge WHERE state='active' AND body->>'kind'='definition'
           AND ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 256`,
          [after],
        )
        if (!batch.length) break
        for (const row of batch) {
          if (!invalidDefinition({ kind: 'definition', subject: row.subject })) continue
          const [changed] = await q(
            `UPDATE knowledge SET state='hidden',rev=rev+1,seq=nextval('knowledge_seq'),embedding=NULL,space=NULL
            WHERE id=$1 AND rev=$2 AND state='active' RETURNING id,rev,body`,
            [row.id, row.rev],
          )
          if (!changed) continue
          await retireDependencies(q, row.id)
          await invalidateUsage(q, row.id)
          await q("INSERT INTO knowledge_history(id,rev,body,event) VALUES($1,$2,$3,'name_review')", [
            row.id,
            changed.rev,
            JSON.stringify(changed.body),
          ])
        }
        if (batch.length < 256) break
        after = batch[batch.length - 1].id
      }
      await indexOldSenses(q)
    })
  }
  async stamp() {
    const [s] = await this.db.read(
      'SELECT epoch,coalesce((SELECT max(seq) FROM knowledge),0)::float8 AS sequence FROM synap_meta',
    )
    return stampSchema.parse(s)
  }
  async recallLeads(raw: unknown) {
    const { refs } = leadRefs.parse(raw)
    const stamp = await this.stamp()
    const pending = await this.leads.select(refs)
    const latest = await this.stamp()
    if (missingHandoff(pending)) return { ...latest, pending: [] }
    return {
      ...stamp,
      pending: latest.epoch === stamp.epoch && latest.sequence === stamp.sequence ? pending : [],
    }
  }
  async changes(after: number, includeLeads = false, checks = true, workflows = true) {
    const stamp = await this.stamp()
    const changes = await this.db.read(
      `SELECT id,rev,seq::float8 AS seq,CASE WHEN state='active' THEN body END AS claim,
 CASE WHEN state='pending' AND source='idle' THEN body END AS lead FROM knowledge
   WHERE seq>$1 AND seq<=$2 ORDER BY seq LIMIT 128`,
      [after, stamp.sequence],
    )
    return {
      ...stamp,
      changes: changes.map(({ lead, ...c }) =>
        includeLeads &&
        lead &&
        (workflows || !lead.usage?.workflow) &&
        (checks ||
          (!lead.usage?.detail &&
            lead.summary.length <= 120 &&
            (!lead.usage || (lead.usage.role.length >= 2 && lead.usage.peer.length >= 2))))
          ? { ...c, lead }
          : c,
      ),
    }
  }
  async submit(raw: unknown) {
    return this.storeEntry(submission.parse(raw))
  }
  async submitLead(raw: unknown) {
    try {
      return await this.storeEntry(sendSuggestion.parse(raw))
    } catch (error) {
      if (error instanceof MissingDefinition) return { status: 'held', id: null }
      throw error
    }
  }
  async retract(raw: unknown) {
    const { correct, origin } = retraction.parse(raw)
    return this.db.write(async (q) => {
      const [receipt] = await q('SELECT * FROM knowledge_receipts WHERE request=$1', [correct])
      if (receipt && receipt.origin !== origin) return { accepted: false }
      await q('INSERT INTO usage_retractions VALUES($1,$2) ON CONFLICT DO NOTHING', [correct, origin])
      if (receipt?.status === 'published') {
        const [row] = await q(
          `SELECT id,rev,body,digest FROM knowledge WHERE id=$1 AND state='pending' AND (body ? 'usage' OR digest=$2)`,
          [receipt.node, receipt.digest],
        )
        if (row) await editLead(q, row, 'hide')
      }
      return { accepted: true }
    })
  }
  private async storeEntry(a: z.infer<typeof submission> | z.infer<typeof sendSuggestion>) {
    const c = 'claim' in a ? canonicalClaim(a.claim) : null
    const digest = 'lead' in a ? suggestionKey(a.lead) : claimKey(c!)
    return this.db.write(async (q) => {
      if (
        'lead' in a &&
        (await q('SELECT 1 FROM usage_retractions WHERE request=$1 AND origin=$2', [a.request, a.origin]))
          .length
      )
        return { status: 'held', id: null }
      const [old] = await q('SELECT * FROM knowledge_receipts WHERE request=$1', [a.request])
      if (old) {
        if (old.origin !== a.origin || old.digest !== digest) return { status: 'invalid' }
        if (c && invalidDefinition(c)) return { status: 'held', id: null }
        if (
          'lead' in a &&
          old.node &&
          !(
            await q("SELECT 1 FROM knowledge WHERE id=$1 AND digest=$2 AND state='pending'", [
              old.node,
              digest,
            ])
          ).length
        )
          return { status: 'held', id: null }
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
      if (c && invalidDefinition(c)) return receipt('held', null)
      const [held] = await q('SELECT until_ms FROM knowledge_retired WHERE digest=$1', [digest])
      if (
        (a.at ?? 0) > Date.now() + 60000 ||
        (held && (a.at === null || a.at <= Number(held.until_ms) || Date.now() <= Number(held.until_ms)))
      )
        return receipt('held', null)
      const [exists] = await q('SELECT id,state FROM knowledge WHERE digest=$1', [digest])
      if (exists)
        return receipt(exists.state === ('lead' in a ? 'pending' : 'active') ? 'exists' : 'held', exists.id)
      const id = randomUUID()
      if ('lead' in a) {
        await q(
          `INSERT INTO knowledge(project,edition,subject,slot,digest,body,words,refs,id,rev,source,state,senses)
        VALUES('','','','',$1,$2,$3,'{}',$4,1,'idle','pending',$5)`,
          [digest, JSON.stringify(a.lead), lexemes([a.lead.summary]), id, senseNames(a.lead)],
        )
        await q("INSERT INTO knowledge_history(id,rev,body,event) VALUES($1,1,$2,'candidate')", [
          id,
          JSON.stringify(a.lead),
        ])
        if (a.lead.usage) await connectUsage(q, { id, rev: 1 }, a.lead.usage)
        return receipt('published', id)
      }
      if (!c) throw Error('invalid claim')
      await q(
        `INSERT INTO knowledge(project,edition,subject,slot,digest,body,words,refs,id,rev,source,state,senses)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1,'declaration','active',$10)`,
        [...terms(c), id, senseNames(c)],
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
    const { id, rev, action, replacement, lead, requires } = moderation.parse(raw)
    if (requires && (!lead?.usage || action !== 'revise')) throw Error('usage revision required')
    return this.db.write(async (q) => {
      const [old] = await q("SELECT * FROM knowledge WHERE id=$1 AND rev=$2 AND state<>'deleted'", [id, rev])
      if (!old) throw Error('stale knowledge revision')
      if (action === 'delete') {
        const history = await q('SELECT body FROM knowledge_history WHERE id=$1 AND body IS NOT NULL', [id])
        const row = archiveRow.parse({
          event: randomUUID(),
          at: Date.now(),
          id,
          digests: [
            ...new Set(
              history.map((r) =>
                old.source === 'idle'
                  ? suggestionKey(suggestion.parse(r.body))
                  : claimKey(canonicalClaim(r.body)),
              ),
            ),
          ],
        })
        appendFileSync(this.archive, JSON.stringify(row) + '\n', { flush: true, mode: 0o600 })
        await erase(q, row)
      } else if (old.source === 'idle') {
        if (replacement || (action === 'revise') !== !!lead)
          throw Error('expected abstract candidate revision')
        if (old.state === 'stale' && (action === 'keep' || (action === 'revise' && !requires)))
          throw Error('missing independent basis')
        await editLead(q, old, action, lead, requires)
      } else {
        if (lead) throw Error('unexpected candidate')
        if ((action === 'revise') !== !!replacement) throw Error('replacement required only for revision')
        await retireDependencies(q, id)
        await invalidateUsage(q, id)
        const c = canonicalClaim(replacement ?? old.body)
        if (action !== 'hide' && invalidDefinition(c)) throw Error('invalid definition term')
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
       state=$9,rev=rev+1,source=$10,embedding=NULL,space=NULL,senses=$12,seq=nextval('knowledge_seq') WHERE id=$11`,
          [
            ...terms(c),
            action === 'hide' ? 'hidden' : 'active',
            replacement ? 'operator' : old.source,
            id,
            senseNames(c),
          ],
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
  async lookup(input: unknown, mode: 'flat' | 'graph' = 'graph'): Promise<KnowledgeResult> {
    const a = querySchema.parse(input)
    const found = await this.lookupClaims(a, mode)
    if (a.transferOnly || ['stale', 'conflict'].includes(found.state)) return found
    const expand = mode === 'graph' && a.purpose !== 'explain'
    if (found.explanation) return found
    const coverage = { complete: false }
    const pending = await this.leads.search(a.terms, expand, coverage)
    if (!pending.length && !a.workflowRef) return found
    const reviewed = pending.length > 1 ? await this.senses.links(pending) : undefined
    const current = await this.stamp()
    if (current.sequence !== found.sequence || current.epoch !== found.epoch)
      return { ...current, state: 'stale', items: [], candidates: [], hypotheses: [], adviceOnly: true }
    const chain = expand
      ? chainOf(pending, coverage.complete && a.purpose === 'diagnose' && a.terms.length > 1)
      : undefined
    if (expand && !chain && a.purpose === 'diagnose' && a.terms.length > 1 && missingHandoff(pending))
      return { ...found, compositionStop: 'missing_binding' }
    // Resolve only a still eligible search hit, never whatever revision
    // happens to hold the id now. Recheck its opponents and the library clock.
    if (a.workflowRef) {
      const ref = a.workflowRef
      const eligible = pending.some((x) => x.id === ref.id && x.rev === ref.rev)
      const detail = eligible ? await this.leads.select([ref]) : []
      const latest = await this.stamp()
      const base = { ...latest, items: [], candidates: [], hypotheses: [], adviceOnly: true as const }
      if (
        !detail[0]?.usage?.workflow ||
        latest.epoch !== current.epoch ||
        latest.sequence !== current.sequence
      )
        return { ...base, state: 'stale' }
      return { ...base, state: 'unknown', pending: detail }
    }
    // Drop optional trace details before the condition or an entire link.
    // Never splice an isolated suffix into a shortened verified path.
    for (const item of [...pending].reverse()) {
      if (Buffer.byteLength(JSON.stringify({ ...found, pending, chain })) <= 2800) break
      if (item.usage?.workflow) {
        delete item.usage.workflow
        item.workflowAvailable = true
      }
    }
    if (chain) {
      const path = { ...found, pending, chain }
      return Buffer.byteLength(JSON.stringify(path)) <= 2800 ? path : found
    }
    while (pending.length && Buffer.byteLength(JSON.stringify({ ...found, pending })) > 2800) pending.pop()
    if (!pending.length) return found
    const senses = pending
      .flatMap(({ id, rev }) =>
        (reviewed?.get(id) ?? [])
          .filter((x) => x.peer > id && pending.some((p) => p.id === x.peer && p.rev === x.revision))
          .map((x) => ({ id, rev, ...x })),
      )
      .slice(0, 12)
    if (senses.length && Buffer.byteLength(JSON.stringify({ ...found, pending, senses })) <= 2800)
      return { ...found, pending, senses }
    return { ...found, pending }
  }
  private async lookupClaims(input: unknown, mode: 'flat' | 'graph'): Promise<KnowledgeResult> {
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
    const suggest = async (
      candidates: string[] = [],
      subjects = keys,
      definition?: KnowledgeResult['definition'],
    ) => {
      const suggestions = mode === 'graph' ? await transferable(this.db, project, subjects, given) : []
      const current = await this.stamp()
      if (current.epoch !== stamp.epoch || current.sequence !== stamp.sequence) return result('stale')
      const response = result(candidates.length ? 'insufficient' : 'unknown', [], candidates, suggestions)
      if (definition) response.definition = definition
      while (Buffer.byteLength(JSON.stringify(response)) > 2800 && response.hypotheses.length)
        response.hypotheses.pop()
      return response
    }
    if (a.transferOnly) return suggest()
    if (a.purpose === 'explain') {
      // A definition is independently readable. Never follow a naming
      // reference into a procedure or combine several readings as one fact.
      if (keys.length !== 1) return result('insufficient')
      const names = await this.db.read(
        `SELECT DISTINCT subject FROM knowledge
        WHERE project=$1 AND edition=$2 AND state='active' AND body->>'kind'='definition'
        AND (subject=$3 OR lower(body->>'value')=$3) LIMIT 7`,
        [project, version, keys[0]],
      )
      if (!names.length) return result('unknown')
      if (names.length > 6) return result('insufficient')
      const rows = await this.db.read(
        `SELECT id,rev,body FROM knowledge WHERE project=$1 AND edition=$2 AND state='active'
        AND subject=ANY($3::text[]) AND body->>'kind'='definition' ORDER BY subject,digest LIMIT 7`,
        [project, version, names.map((x) => x.subject)],
      )
      if (rows.length > 6) return result('insufficient')
      const entries: NonNullable<KnowledgeResult['explanation']>['entries'] = []
      for (const row of rows) {
        const c: Claim = row.body
        if (c.condition && !given?.includes(fold(c.condition))) continue
        if (deniedName(c)) return result('conflict')
        if (c.related.some((x) => fold(x) !== fold(c.value))) return result('insufficient')
        const blocked = await disputes(this.db.read, c, row.id)
        if (blocked.some((x) => x.blocked || x.body.kind !== 'definition' || deniedName(x.body)))
          return result('conflict')
        entries.push({ id: row.id, rev: row.rev, subject: c.subject, value: c.value, condition: c.condition })
      }
      if (!entries.some((x) => [fold(x.subject), fold(x.value)].includes(keys[0])))
        return result('insufficient')
      const links = entries.length > 1 ? await this.senses.links(entries) : undefined
      // Preserve the matched spelling for reverse lookups and each original
      // reference. This projection cannot change dependency or execution checks.
      const groups = partitionSenses(
        entries.sort((x, y) => x.id.localeCompare(y.id)),
        (x, y) =>
          !!links
            ?.get(x.id)
            ?.some(
              (e) =>
                e.result === 'same' && e.peer === y.id && e.revision === y.rev && e.name === fold(x.subject),
            ),
      )
      const senses = groups.map((g) => {
        const anchor = g.find((x) => fold(x.value) === keys[0]) ?? g[0]
        const equivalents = g.filter((x) => x !== anchor).map(({ id, rev, value }) => ({ id, rev, value }))
        return equivalents.length ? { ...anchor, equivalents } : anchor
      })
      const current = await this.stamp()
      if (current.epoch !== stamp.epoch || current.sequence !== stamp.sequence) return result('stale')
      const response = knowledgeResult.parse({
        ...result(senses.length === 1 ? 'match' : 'insufficient'),
        explanation: { status: senses.length === 1 ? 'single' : 'alternatives', entries: senses },
      })
      return Buffer.byteLength(JSON.stringify(response)) <= 2800 ? response : result('insufficient')
    }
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
      return suggest([...new Set<string>(roots.map((x) => x.body.subject))].slice(0, 3))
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
        if (node.body.kind === 'counterexample') return result('conflict')
        const conflicts = await disputes(this.db.read, node.body, node.id)
        if (conflicts.length)
          return result(conflicts.every((r) => r.blocked === 'uncertain') ? 'insufficient' : 'conflict')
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
        if (node.refs.some((target: string) => !links.some((x) => x.subject === target))) {
          // A newly taught alias may name a method this project has never seen.
          // Return only a hypothesis, never fill an incomplete proof with another scope.
          const target = node.refs[0]
          if (
            depth === 0 &&
            frontier.length === 1 &&
            node.body.kind === 'definition' &&
            node.refs.length === 1 &&
            fold(node.body.value) === target &&
            !node.body.condition &&
            !(
              await this.db.read(
                'SELECT 1 FROM knowledge WHERE project=$1 AND edition=$2 AND subject=$3 LIMIT 1',
                [project, version, target],
              )
            ).length
          )
            return suggest(
              [node.body.value],
              [target],
              project && keys.length === 1 && node.subject === keys[0]
                ? { id: node.id, rev: node.rev, subject: node.body.subject, value: node.body.related[0] }
                : undefined,
            )
          return result('insufficient')
        }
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
