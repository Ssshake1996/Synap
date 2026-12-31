import type { Personal } from './local.js'
import type { Discovery } from './discovery.js'
import type { Pattern } from './digest.js'
import { fold, suggestion, suggestionKey } from '../shared/claims.js'
import { sha } from '../shared/method.js'
import { displayTerm, explainDetail } from '../shared/discovery.js'
import { signature } from '../shared/usage.js'

export function initConcepts(l: Personal) {
  // Name keys are for local navigation only. Never reuse one as a claim,
  // a publication identity, an edge, or an indication of semantic agreement.
  l.db.function('synap_term', { deterministic: true }, (name) => fold(String(name)))
  l.db.function(
    'synap_shelf',
    { deterministic: true },
    (library, name) => 'g' + sha(JSON.stringify([library, fold(String(name))])),
  )
  l.db.function('synap_reading', { deterministic: true }, (body, origin) => {
    const { name, local, meaning, detail } = JSON.parse(String(body))
    // Older concept IDs can span different actions at the same condition.
    // Preserve the structured check, including polarity, guard and workflow.
    const use = origin ? JSON.parse(String(origin)) : undefined
    return (
      'd' +
      sha(
        JSON.stringify([
          fold(name),
          !!local,
          meaning,
          detail?.terms.map(fold),
          detail?.condition,
          detail?.operation,
          detail?.verify,
          use && signature(use),
        ]),
      )
    )
  })
  l.db.exec(`CREATE TABLE IF NOT EXISTS study_terms(
 s TEXT NOT NULL,seq INTEGER NOT NULL,proof TEXT NOT NULL, fingerprint TEXT NOT NULL,
 concept TEXT NOT NULL,term TEXT NOT NULL,body TEXT NOT NULL,created INTEGER NOT NULL,
 PRIMARY KEY(s,seq,concept,fingerprint),
 FOREIGN KEY(s,fingerprint) REFERENCES learning_notes(s,fingerprint) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS study_name ON study_terms(term,s);
 CREATE INDEX IF NOT EXISTS study_latest ON study_terms(concept,created);
 CREATE TABLE IF NOT EXISTS study_clues(
 s TEXT NOT NULL REFERENCES learning_progress(s) ON DELETE CASCADE,seq INTEGER NOT NULL,proof TEXT NOT NULL,token TEXT NOT NULL, PRIMARY KEY(s,seq,token));
 CREATE TABLE IF NOT EXISTS study_metrics(
 s TEXT NOT NULL REFERENCES learning_progress(s) ON DELETE CASCADE, seq INTEGER NOT NULL,
 proposed INTEGER NOT NULL,kept INTEGER NOT NULL,invalid INTEGER NOT NULL,PRIMARY KEY(s,seq));
 CREATE TABLE IF NOT EXISTS study_replay(
 s TEXT NOT NULL REFERENCES learning_progress(s) ON DELETE CASCADE,seq INTEGER NOT NULL,
 proof TEXT NOT NULL,version INTEGER NOT NULL,state TEXT NOT NULL, PRIMARY KEY(s,seq,version));
 UPDATE study_replay SET state='failed' WHERE state='running';`)
}
// Each term is a view of evidence, never another vote or a second upload.
// The local key may include a masked name. Only the validated check is staged.
export function saveDiscoveries(
  l: Personal,
  s: string,
  seq: number,
  proof: string,
  d: Discovery,
  patterns: Pattern[],
  at: number | null,
  backfill?: string,
) {
  const now = Date.now()
  const stored = new Set<string>()
  for (const name of d.clues ?? [])
    l.run('INSERT OR IGNORE INTO study_clues VALUES(?,?,?,?)', s, seq, proof, sha(fold(name)))
  for (const check of [...d.checks, undefined]) {
    const linked = check && patterns.find((p) => p.index === check.use && p.usage.detail === check.detail)
    const terms = d.concepts.filter((c) =>
      check ? check.refs.includes(c.ref) : !!c.meaning && !stored.has(c.ref),
    )
    if (!terms.length && !check) continue
    if (!check && terms.length !== 1) continue
    const meaning = terms[0]?.meaning
    const summary = check ? explainDetail(check.detail) : displayTerm(terms[0].name) + ' · ' + meaning
    const lead = suggestion.safeParse({ grade: 'hypothesis', summary })
    if (!lead.success) continue
    const key = backfill ?? (linked ? sha('use:' + signature(linked.usage)) : suggestionKey(lead.data))
    if (
      !check &&
      meaning &&
      l.get(
        `SELECT 1 FROM scope_queue WHERE library=? AND s=? AND state IN ('queued','exists','published')
     AND json_extract(body,'$.kind')='definition' AND synap_fold(json_extract(body,'$.subject'))=synap_fold(?)
     AND synap_fold(json_extract(body,'$.value'))=synap_fold(?)`,
        l.library,
        s,
        terms[0].name,
        meaning,
      )
    ) {
      stored.add(terms[0].ref)
      continue
    }
    if (!backfill && !linked) {
      l.run("INSERT OR IGNORE INTO learning_notes VALUES(?,?,'hypothesis',?,?)", s, key, summary, now)
      // A local definition may contain a private alias. The declaration tool
      // handles server publication only after grounding the complete sentence.
      if (check) l.leads.stage(s, key, now, at)
    }
    for (const term of terms) {
      const name = displayTerm(term.name)
      // Separate scoped and ambiguous observations. Same spelling alone cannot
      // promote an observation to a shared definition or join two identities.
      const concept = sha(
        JSON.stringify([fold(name), term.meaning ?? '', term.local ? s : '', check?.detail.condition ?? '']),
      )
      const body = {
        name,
        local: term.local && linked?.usage.term !== term.name,
        via: term.via,
        meaning: term.meaning,
        detail: check?.detail,
      }
      l.run(
        'INSERT OR IGNORE INTO study_terms VALUES(?,?,?,?,?,?,?,?)',
        s,
        seq,
        proof,
        key,
        concept,
        fold(name),
        JSON.stringify(body),
        now,
      )
      l.run('DELETE FROM study_clues WHERE s=? AND token=?', s, sha(fold(term.name)))
      stored.add(term.ref)
    }
  }
  l.run('INSERT OR IGNORE INTO study_metrics VALUES(?,?,?,?,?)', s, seq, d.proposed, stored.size, d.invalid)
}

const sourcedTerms = `SELECT a.* ,coalesce(q.state,'local') AS state FROM study_terms a
 JOIN sessions x ON a.s=x.s JOIN ownership w ON a.s=w.s
 LEFT JOIN lead_queue q ON a.s=q.s AND a.fingerprint=q.fingerprint
 WHERE x.private=0 AND w.library=(SELECT v FROM kv WHERE k='library')
 AND (q.state IS NULL OR q.state IN ('queued','exists','published'))`

const validLabel = "synap_name(json_extract(body,'$.name'),json_extract(body,'$.via'))"
export const activeTerms = `SELECT * FROM (${sourcedTerms}) WHERE ${validLabel}`
const definitions = `SELECT synap_term(json_extract(q.body,'$.subject')) term,
 json_extract(q.body,'$.value') meaning,q.state FROM qualified_queue q
 JOIN sessions x ON q.s=x.s JOIN ownership w ON q.s=w.s
 WHERE x.private=0 AND w.library=(SELECT v FROM kv WHERE k='library') AND q.library=w.library
 AND q.state IN ('published','exists','queued') AND json_extract(q.body,'$.kind')='definition'`

export function discoveryStats(l: Personal) {
  if (l.value('private') === '1') return
  const counts = l.get(
    `SELECT count(*) turns,coalesce(sum(proposed),0) proposed, coalesce(sum(kept),0) kept, coalesce(sum(invalid),0) invalid
 FROM study_metrics JOIN sessions USING(s) JOIN ownership USING(s)
 WHERE private=0 AND library=?`,
    l.library,
  )
  const live = l.get(
    `SELECT count(DISTINCT term) visible,
 count(DISTINCT CASE WHEN state='exists' THEN term END) known FROM (
 SELECT term,state FROM (${activeTerms}) UNION ALL SELECT term,state FROM (${definitions}))`,
  )
  const replay = l.get(
    `SELECT count(*) FILTER (WHERE state IN ('queued','running')) queued,count(*) FILTER(WHERE state='done') completed,count(*) FILTER(WHERE state='failed') failed FROM study_replay JOIN ownership USING(s) WHERE library=?`,
    l.library,
  )
  const { clues } = l.get(
    'SELECT count(*) clues FROM study_clues JOIN ownership USING(s) JOIN sessions USING(s) WHERE library=? AND private=0',
    l.library,
  )
  const { excluded } = l.get(
    `SELECT
   (SELECT count(DISTINCT concept) FROM (${sourcedTerms}) WHERE NOT ${validLabel})+
   (SELECT count(DISTINCT q.digest) FROM scope_queue q JOIN ownership w USING(s) JOIN sessions x USING(s)
    WHERE q.library=? AND w.library=q.library AND x.private=0 AND q.state IN('queued','exists','published')
    AND json_extract(q.body,'$.kind')='definition' AND NOT synap_name(json_extract(q.body,'$.subject'),'word')) excluded`,
    l.library,
  )
  return { ...counts, ...live, ...replay, clues, excluded }
}

// Return hints on this device only. No text, aliases or their hashes enter a team request.
export function personalChecks(l: Personal, query: string) {
  if (l.value('private') === '1' || !safeQuery(query)) return []
  const text = fold(query)
  const hits = l.rows(
    `WITH hits AS (SELECT * FROM (${activeTerms}) WHERE instr(?,term)>0),
 ambiguous AS (SELECT term FROM (
   SELECT term,json_extract(body,'$.meaning') meaning FROM hits
   UNION ALL SELECT term,meaning FROM (${definitions}) WHERE instr(?,term)>0
 ) GROUP BY term HAVING count(DISTINCT meaning)>1)
 SELECT h.term,h.body,max(h.created) latest FROM hits h
 LEFT JOIN usage_origin u ON u.s=h.s AND u.fingerprint=h.fingerprint
 WHERE h.state IN ('local','queued') AND h.term NOT IN (SELECT term FROM ambiguous)
 AND json_extract(h.body,'$.detail') IS NOT NULL
 AND coalesce(json_extract(u.body,'$.negative'),0)=0
 GROUP BY h.term,json_extract(h.body,'$.detail') ORDER BY length(h.term) DESC,latest DESC LIMIT 24`,
    text,
    text,
  )
  const items = new Set<string>()
  for (const { term, body } of hits) {
    const i = text.indexOf(term)
    if (
      (/[a-z0-9_]$/.test(term) && /[a-z0-9_]/.test(text[i + term.length] ?? '')) ||
      (/^[a-z0-9_]/.test(term) && /[a-z0-9_]/.test(text[i - 1] ?? ''))
    )
      continue
    const r = JSON.parse(body)
    if (!r.detail) continue
    const safe = explainDetail(r.detail)
    if (safe.length < 155) items.add(safe)
    if (items.size === 2) break
  }
  return [...items]
}
function safeQuery(q: string) {
  return q.length >= 2 && q.length <= 2048
}
