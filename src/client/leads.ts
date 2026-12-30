import { randomUUID } from 'node:crypto'
import { fold, lexemes, safeSource, suggestion, suggestionKey, type Suggestion } from '../shared/claims.js'
import type { Personal } from './local.js'
import { orderCards, type Card } from '../shared/usage.js'

const source = ` FROM lead_queue q JOIN ownership w USING(s) JOIN sessions x USING(s)
 JOIN learning_notes n ON n.s=q.s AND n.fingerprint=q.fingerprint
 WHERE x.private=0 AND x.parent IS NULL AND w.library=?`
const tokens = (s: string) => lexemes([s]).filter((k) => k.length >= 2 && k.length <= 32 && !/\s/.test(k))
// Only indexed vocabulary from the team cache can select a reference. No
// user text, inferred keywords or local fingerprints are sent by auto recall.
export class Leads {
  constructor(private l: Personal) {
    l.db.exec(`CREATE TABLE IF NOT EXISTS lead_queue(
 s TEXT NOT NULL, fingerprint TEXT NOT NULL, digest TEXT NOT NULL,request TEXT UNIQUE NOT NULL,
 at INTEGER,created INTEGER NOT NULL,state TEXT NOT NULL,node TEXT,
 PRIMARY KEY(s,fingerprint), FOREIGN KEY(s,fingerprint) REFERENCES learning_notes(s,fingerprint) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS lead_due ON lead_queue(state,created);
 CREATE INDEX IF NOT EXISTS lead_node ON lead_queue(node);
 CREATE INDEX IF NOT EXISTS lead_known ON lead_queue(digest,state);
 CREATE TABLE IF NOT EXISTS lead_cache(library TEXT,id TEXT,rev INTEGER,digest TEXT,PRIMARY KEY(library,id));
 CREATE INDEX IF NOT EXISTS lead_digest ON lead_cache(library,digest);
 CREATE TABLE IF NOT EXISTS lead_words(library TEXT,word TEXT,id TEXT,
 PRIMARY KEY(library,word,id), FOREIGN KEY(library,id) REFERENCES lead_cache(library,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS lead_by_id ON lead_words(library,id);
 CREATE TABLE IF NOT EXISTS usage_cache(library TEXT,id TEXT,body TEXT NOT NULL,
 PRIMARY KEY(library,id),FOREIGN KEY(library,id) REFERENCES lead_cache(library,id) ON DELETE CASCADE);`)
    // RC4 recorded analysis time only. A null observation time can enter an
    // empty library, but can never satisfy a post-deletion freshness check.
    if (!l.value('leadMigration'))
      l.tx(() => {
        for (const n of l.rows('SELECT * FROM learning_notes'))
          this.stage(n.s, n.fingerprint, n.created, null)
        l.set('leadMigration', '1')
      })
  }
  stage(s: string, fingerprint: string, created: number, at: number | null) {
    const l = this.l
    const n = l.get(
      `SELECT n.grade,n.summary,w.library FROM learning_notes n JOIN sessions x USING(s)
 JOIN ownership w USING(s) WHERE x.s=? AND fingerprint=? AND x.parent IS NULL AND x.private=0`,
      s,
      fingerprint,
    )
    if (!n || l.privateMode(s)) return
    const use = l.get('SELECT body FROM usage_origin WHERE s=? AND fingerprint=?', s, fingerprint)
    const lead = suggestion.safeParse({
      grade: n.grade,
      summary: n.summary,
      ...(use ? { usage: JSON.parse(use.body) } : {}),
    })
    if (!lead.success) return
    const digest = suggestionKey(lead.data)
    const old = l.get('SELECT id FROM lead_cache WHERE library=? AND digest=?', n.library, digest)
    l.run(
      `INSERT INTO lead_queue VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(s,fingerprint) DO UPDATE SET request=excluded.request,at=excluded.at,created=excluded.created,state=excluded.state,node=excluded.node
 WHERE lead_queue.state IN ('retired','held') AND excluded.at>coalesce(lead_queue.at,0)`,
      s,
      fingerprint,
      digest,
      randomUUID(),
      at,
      created,
      old ? 'exists' : 'queued',
      old?.id ?? null,
    )
  }
  pending(structured = true, checks = true, flows = true) {
    return this.l.rows(
      `SELECT q.request,q.s,q.at,q.digest,n.summary,n.grade,
        (SELECT body FROM usage_origin u WHERE u.s=q.s AND u.fingerprint=q.fingerprint) AS pattern` +
        source +
        " AND q.state='queued'" +
        (structured ? '' : ' AND pattern IS NULL') +
        (flows ? '' : " AND (pattern IS NULL OR json_type(pattern,'$.workflow') IS NULL)") +
        (checks
          ? ''
          : " AND (pattern IS NULL OR (json_extract(pattern,'$.detail') IS NULL AND length(n.summary)<=120 AND length(json_extract(pattern,'$.role'))>=2 AND length(json_extract(pattern,'$.peer'))>=2)) AND length(n.summary)<=120") +
        ' ORDER BY q.created LIMIT 16',
      this.l.library,
    )
  }
  apply(id: string, rev: number, lead?: Suggestion) {
    const l = this.l,
      lib = l.library,
      digest = lead ? suggestionKey(lead) : undefined
    const prior = l.get('SELECT digest FROM lead_cache WHERE library=? AND id=?', lib, id)
    if (!lead || (prior && prior.digest !== digest))
      l.run(
        "UPDATE lead_queue SET state='retired' WHERE node=? AND s IN (SELECT s FROM ownership WHERE library=?)",
        id,
        lib,
      )
    if (prior) l.run('DELETE FROM lead_cache WHERE library=? AND id=?', lib, id)
    if (!lead) return
    l.run('INSERT INTO lead_cache VALUES(?,?,?,?)', lib, id, rev, digest)
    if (lead.usage) l.run('INSERT INTO usage_cache VALUES(?,?,?)', lib, id, JSON.stringify(lead.usage))
    l.run(
      'INSERT OR IGNORE INTO lead_words SELECT ?,value,? FROM json_each(?)',
      lib,
      id,
      JSON.stringify(tokens(lead.summary)),
    )
    l.run(
      `UPDATE lead_queue SET state=CASE WHEN state='published' THEN state ELSE 'exists' END,node=?
 WHERE digest=? AND s IN (SELECT s FROM ownership WHERE library=?)`,
      id,
      digest,
      lib,
    )
  }
  reset() {
    this.l.run('DELETE FROM lead_cache WHERE library=?', this.l.library)
    this.l.run(
      "UPDATE lead_queue SET state='retired' WHERE state IN ('exists','published') AND s IN (SELECT s FROM ownership WHERE library=?)",
      this.l.library,
    )
  }
  nominate(concepts: string[] = []) {
    // Derive a query exclusively from team-issued labels, never raw model input.
    if (!concepts.length || concepts.some((x) => !safeSource(x))) return
    const known = this.l.rows(
      `SELECT DISTINCT c.word FROM lead_words c JOIN usage_cache u USING(library,id)
      WHERE library=? AND word IN (SELECT value FROM json_each(?)) LIMIT 4`,
      this.l.library,
      JSON.stringify(tokens(concepts.join(' '))),
    )
    if (!known.length) return
    return {
      project: '',
      version: '',
      purpose: 'diagnose' as const,
      terms: known.map((x) => x.word as string),
    }
  }
  match(text: string): { id: string; rev: number }[] {
    if (!safeSource(text) || text.length > 2048) return []
    const keys = tokens(fold(text))
    if (!keys.length) return []
    const results = this.l.rows(
      `SELECT c.id,c.rev,u.body FROM lead_words w JOIN lead_cache c USING(library,id)
 LEFT JOIN usage_cache u USING(library,id)
 WHERE w.library=? AND word IN (SELECT value FROM json_each(?))
 GROUP BY c.id,c.rev ORDER BY max(CASE WHEN w.word=lower(json_extract(u.body,'$.term'))
 OR EXISTS(SELECT 1 FROM json_each(u.body,'$.detail.terms') WHERE value=w.word) THEN 1 ELSE 0 END) DESC,count(*) DESC,c.id LIMIT 16`,
      this.l.library,
      JSON.stringify(keys),
    )
    const choices: Card[] = results
      .filter((r) => r.body)
      .map((r) => ({ id: r.id, rev: r.rev, usage: JSON.parse(r.body) }))
    const path = results[0]?.body ? orderCards(choices) : []
    if (path.length === 2 && !path.some((x) => x.usage.negative)) {
      const extra = choices.find(
        (c) => !c.usage.negative && !path.some((x) => x.usage.offers === c.usage.offers),
      )
      if (extra) path.push(extra)
    }
    return (path.length >= 2 ? path : results.slice(0, 3)).map(({ id, rev }) => ({ id, rev }))
  }
  panel(matches: (r: { text: string }) => boolean, limit: number, search: boolean) {
    const l = this.l
    const select = (state: 'queued' | 'published') => {
      const from = source + ' AND q.state=?'
      const total = l.get('SELECT count(DISTINCT q.digest) n' + from, l.library, state).n
      const entries = l
        .rows(
          'SELECT q.digest,n.summary,max(q.created) created' +
            from +
            ' GROUP BY q.digest ORDER BY created DESC LIMIT ?',
          l.library,
          state,
          search ? 2048 : limit,
        )
        .map((r) => ({
          text: '待验证 · ' + r.summary,
          code: r.digest.slice(0, 8),
          detail: undefined,
          created: r.created,
          ...(state === 'published' ? { state: 'unverified' } : {}),
        }))
        .filter(matches)
        .slice(0, limit)
      return { total, entries }
    }
    return { sending: select('queued'), sent: select('published') }
  }
}
