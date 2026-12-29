import { nameForm } from '../shared/naming.js'
import { randomUUID } from 'node:crypto'
import type { Personal } from './local.js'
import {
  changePage,
  claimKey,
  claimSchema,
  extractClaims,
  reviewClaims,
  fold,
  lexemes,
  safeSource,
  type KnowledgeQuery,
  type Claim,
} from '../shared/claims.js'

// A local dictionary is built solely from learned entities. Matching names here
// is an exact index lookup. Natural language is interpreted by the host agent.
function mentions(text: string, label: string) {
  let from = 0
  while (label) {
    const i = text.indexOf(label, from)
    if (i < 0) return false
    const ascii = (x?: string) => !!x && /[a-z0-9_]/i.test(x)
    if (!(ascii(label[0]) && ascii(text[i - 1])) && !(ascii(label.at(-1)) && ascii(text[i + label.length])))
      return true
    from = i + 1
  }
  return false
}
export type ConditionSignal = { role: string; condition: string }
export type Selection = { query: KnowledgeQuery; mentioned: string[] }
export function bindObservations(selection: Selection, observations: ConditionSignal[] = []): KnowledgeQuery {
  const { query, mentioned } = selection
  const given = mentioned.filter((c) => {
    const signals = observations.filter((o) => fold(o.condition) === fold(c))
    return signals.length > 0 && signals.every((o) => o.role === 'observed')
  })
  return given.length && given.length <= 6 ? { ...query, given } : query
}
export class LocalClaims {
  constructor(private l: Personal) {
    // Re-evaluate old and incoming labels on every read. No rewriting request
    // identities, source notes or tombstones, including on a downgrade.
    l.db.function('synap_name', { deterministic: true }, (s, via) =>
      Number(typeof s === 'string' && nameForm(s, via === 'field') !== 'clause'),
    )
    l.db.exec(`CREATE TABLE IF NOT EXISTS scope_queue(
    request TEXT PRIMARY KEY,s TEXT NOT NULL REFERENCES sessions(s) ON DELETE CASCADE,library TEXT NOT NULL,
    digest TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL,state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS scope_due ON scope_queue(library,state,digest);
    CREATE TABLE IF NOT EXISTS scope_cache(library TEXT,id TEXT,rev INTEGER,body TEXT NOT NULL,
      project TEXT,edition TEXT,subject TEXT,digest TEXT,PRIMARY KEY(library,id));
    CREATE INDEX IF NOT EXISTS scope_entity ON scope_cache(library,project,edition,subject);
    CREATE INDEX IF NOT EXISTS scope_known ON scope_cache(library,digest);
    CREATE INDEX IF NOT EXISTS scope_transfer ON scope_cache(library,substr(subject,1,2),subject,project)
    WHERE project<>'' AND json_extract(body,'$.kind')='procedure';
    CREATE INDEX IF NOT EXISTS scope_parents ON scope_cache(library,subject,json_extract(body,'$.related'),project)
    WHERE project<>'' AND json_extract(body,'$.kind')='procedure' AND json_array_length(body,'$.related') BETWEEN 1 AND 2;
    CREATE TEMP VIEW qualified_queue AS SELECT * FROM scope_queue
     WHERE json_extract(body,'$.kind')<>'definition' OR synap_name(json_extract(body,'$.subject'),'word');
    CREATE TEMP VIEW qualified_cache AS SELECT * FROM scope_cache
     WHERE json_extract(body,'$.kind')<>'definition' OR synap_name(subject,'word');`)
  }
  stage(s: string, text: string, args: unknown, time?: number, previous?: string, assessment?: unknown) {
    if (!this.l.autoExtract || this.l.privateMode(s) || !this.l.belongs(s)) return
    for (const c of assessment === undefined
      ? extractClaims(text, args, previous)
      : reviewClaims(text, args, assessment, previous)) {
      const hash = claimKey(c),
        lib = this.l.library
      if (
        this.l.get(
          `SELECT 1 FROM scope_queue WHERE library=? AND digest=? AND state IN('staged','queued')
                  UNION SELECT 1 FROM scope_cache WHERE library=? AND digest=?`,
          lib,
          hash,
          lib,
          hash,
        )
      )
        continue
      this.l.run(
        "INSERT INTO scope_queue VALUES(?,?,?,?,?,?,'staged')",
        randomUUID(),
        s,
        lib,
        hash,
        JSON.stringify(c),
        time && Number.isSafeInteger(time) && time > 0 ? Math.min(time, Date.now()) : Date.now(),
      )
    }
  }
  finish(s: string, completed: boolean) {
    if (!completed || !this.l.autoExtract || this.l.privateMode(s) || !this.l.belongs(s))
      this.l.run("DELETE FROM scope_queue WHERE s=? AND state='staged'", s)
    else this.l.run("UPDATE scope_queue SET state='queued' WHERE s=? AND state='staged'", s)
  }
  pending() {
    return this.l.rows(
      `SELECT q.request,q.body,q.at,q.s FROM qualified_queue q JOIN sessions t USING(s) JOIN ownership w USING(s)
    WHERE t.private=0 AND q.library=? AND w.library=q.library AND q.state='queued' ORDER BY q.at LIMIT 16`,
      this.l.library,
    )
  }
  get cursor() {
    return Number(this.l.value('scoped:' + this.l.library))
  }
  reset() {
    this.l.run(
      "UPDATE scope_queue SET state='unverified' WHERE library=? AND state IN('published','exists')",
      this.l.library,
    )
    this.l.leads.reset()
    this.l.run('DELETE FROM scope_cache WHERE library=?', this.l.library)
    this.l.set('scoped:' + this.l.library, '0')
  }
  apply(raw: unknown, epoch: string) {
    const batch = changePage.parse(raw),
      lib = this.l.library
    if (batch.epoch !== epoch) throw Error('stale snapshot')
    let n = this.cursor
    this.l.tx(() => {
      if (batch.sequence < n) {
        this.reset()
        n = 0
        return
      }
      for (const r of batch.changes) {
        if (r.seq <= n || r.seq > batch.sequence) throw Error('invalid change')
        n = r.seq
        if (r.claim && r.lead) throw Error('ambiguous knowledge')
        this.l.leads.apply(r.id, r.rev, r.lead)
        const c = r.claim
        const previous = this.l.get('SELECT digest FROM scope_cache WHERE library=? AND id=?', lib, r.id)
        if (previous && (!c || previous.digest !== claimKey(c)))
          this.l.run(
            "UPDATE scope_queue SET state='retired' WHERE library=? AND digest=? AND state IN('exists','published','queued')",
            lib,
            previous.digest,
          )
        if (c) {
          this.l.run(
            'INSERT OR REPLACE INTO scope_cache VALUES(?,?,?,?,?,?,?,?)',
            lib,
            r.id,
            r.rev,
            JSON.stringify(c),
            fold(c.project),
            fold(c.version),
            fold(c.subject),
            claimKey(c),
          )
          this.l.run(
            "UPDATE scope_queue SET state='exists' WHERE library=? AND digest=? AND state IN('unverified','queued','retired')",
            lib,
            claimKey(c),
          )
        } else this.l.run('DELETE FROM scope_cache WHERE library=? AND id=?', lib, r.id)
      }
      this.l.set('scoped:' + lib, String(n))
    })
    return n === batch.sequence
  }
  // Offline personal search is explicitly unverified. Never inject a cached team
  // assertion into an agent or use a queued assertion to authorize an action.
  panel(accepted: (entry: { text: string }) => boolean, limit: number, filtering: boolean) {
    const lib = this.l.library
    const select = (state: 'personal' | 'published' | 'queued') => {
      const states =
        state === 'personal'
          ? "('published','exists','queued')"
          : state === 'published'
            ? "('published')"
            : "('queued')"
      const table =
        ' FROM qualified_queue q JOIN sessions t USING(s) WHERE t.private=0 AND q.library=? AND q.state IN ' +
        states
      const total = this.l.get('SELECT count(DISTINCT q.digest) n' + table, lib).n
      const entries = this.l
        .rows(
          'SELECT q.body,q.digest,max(q.at) created' +
            table +
            ' GROUP BY q.digest ORDER BY created DESC LIMIT ?',
          lib,
          filtering ? 2048 : limit,
        )
        .map((r) => {
          const c = claimSchema.parse(JSON.parse(r.body))
          const text = ['项目声明', c.project, c.version, c.subject, c.condition, c.predicate, c.value]
            .filter(Boolean)
            .join(' · ')
          return {
            detail: undefined,
            code: r.digest.slice(0, 8),
            text,
            created: r.created,
            ...(state === 'published' ? { state } : {}),
          }
        })
        .filter(accepted)
      return { total, entries }
    }
    return { personal: select('personal'), sending: select('queued'), sent: select('published') }
  }
  personal(q: KnowledgeQuery) {
    return this.l
      .rows(
        `SELECT DISTINCT body FROM qualified_queue JOIN sessions USING(s)
   WHERE private=0 AND library=? AND state IN('queued','published','exists')`,
        this.l.library,
      )
      .map((r) => claimSchema.parse(JSON.parse(r.body)))
      .filter(
        (c) =>
          fold(c.project) === fold(q.project) &&
          fold(c.version) === fold(q.version) &&
          q.terms.map(fold).includes(fold(c.subject)),
      )
  }
  match(raw: string, evidence?: ConditionSignal[]) {
    const selected = this.select(raw)
    return selected && bindObservations(selected, evidence)
  }
  // A model may nominate a reusable procedure but may not introduce a new
  // term on the wire. Even a perfect match here can only request hypotheses.
  nominate(concepts: string[] = []): KnowledgeQuery | undefined {
    if (
      !concepts.length ||
      concepts.length > 4 ||
      concepts.some((x) => !x.trim() || x.length > 32 || !safeSource(x))
    )
      return
    const names = concepts.map(fold)
    const terms = this.l
      .rows(
        `SELECT subject FROM qualified_cache WHERE library=?
      AND project<>'' AND json_extract(body,'$.kind')='procedure'
      AND substr(subject,1,2) IN (SELECT substr(value,1,2) FROM json_each(?))
      AND subject IN (SELECT value FROM json_each(?))
      GROUP BY subject HAVING count(DISTINCT project)>=2`,
        this.l.library,
        JSON.stringify(names),
        JSON.stringify(names),
      )
      .map((r): string => r.subject)
    terms.sort((a, b) => names.indexOf(a) - names.indexOf(b))
    if (terms.length) return { project: '', version: '', terms, transferOnly: true }
  }
  // Shortlist names locally. Only the server can validate their current
  // eligibility. Do not render a cached title or a project-specific rule.
  shortlist(concepts: string[] = []): KnowledgeQuery | undefined {
    if (
      !concepts.length ||
      concepts.length > 4 ||
      concepts.some((x) => !x.trim() || x.length > 32 || !safeSource(x))
    )
      return
    const keys = new Set(lexemes(concepts))
    const prefix = JSON.stringify([...keys].map((x) => Array.from(x).slice(0, 2).join('')))
    const sql = `SELECT subject, max(json_array_length(body,'$.related')) AS linked FROM qualified_cache WHERE library=?
      AND project<>'' AND json_extract(body,'$.kind')='procedure' `
    const group = ` GROUP BY subject HAVING count(DISTINCT project)>=2 ORDER BY subject `
    let subjects = this.l.rows(
      sql + `AND substr(subject,1,2) IN (SELECT value FROM json_each(?))` + group + 'LIMIT 65',
      this.l.library,
      prefix,
    )
    if (subjects.length > 64) return
    if (!subjects.length) {
      subjects = this.l.rows(sql + group + 'LIMIT 5', this.l.library)
      if (subjects.length > 4) return
    }
    // A user may describe the checks without knowing the name of the method
    // that links them. Surface possible parents for disambiguation only.
    const matched = new Set(subjects.map((r) => r.subject))
    const overlap = new Map<string, number>()
    if (matched.size) {
      const parents = this.l.rows(
        `SELECT subject,json_extract(body,'$.related') AS refs FROM qualified_cache
        WHERE library=? AND project<>'' AND json_extract(body,'$.kind')='procedure'
        AND json_array_length(body,'$.related') BETWEEN 1 AND 2
        GROUP BY subject,json_extract(body,'$.related') HAVING count(DISTINCT project)>=2
        ORDER BY subject LIMIT 65`,
        this.l.library,
      )
      if (parents.length <= 64)
        for (const { subject, refs } of parents) {
          const labels = JSON.parse(refs) as string[]
          const n = labels.filter((key) => matched.has(fold(key))).length
          if (!n || overlap.has(subject)) continue
          overlap.set(subject, n)
          if (!matched.has(subject)) subjects.push({ subject, linked: labels.length })
        }
    }
    const options = subjects
      .map(({ subject, linked }) => ({
        subject: subject as string,
        linked: Number(linked),
        hits: lexemes([subject]).filter((k) => keys.has(k)).length + (overlap.get(subject) ?? 0),
      }))
      .sort((a, b) => b.hits - a.hits || b.linked - a.linked)
      .slice(0, 4)
    if (options.length) return this.nominate(options.map((x) => x.subject))
  }
  select(raw: string): Selection | undefined {
    if (!safeSource(raw)) return
    const text = fold(raw),
      lib = this.l.library
    const query = this.exact(raw)
    if (query) {
      return { query, mentioned: this.conditions(query, text) }
    }
    // Missing scope must never select another project's rules, even with a perfect name hit.
    // Use indexed prefixes to bound work in large team dictionaries.
    const chars = Array.from(text)
    if (!chars.length || chars.length > 2048) return
    const prefixes = new Set(chars.flatMap((ch, i) => [ch, ch + (chars[i + 1] || '')]))
    const terms = this.l
      .rows(
        `SELECT subject FROM qualified_cache WHERE library=?
        AND project<>'' AND json_extract(body,'$.kind')='procedure'
        AND substr(subject,1,2) IN (SELECT value FROM json_each(?))
        AND instr(?,subject)>0 GROUP BY subject HAVING count(DISTINCT project)>=2 LIMIT 9`,
        lib,
        JSON.stringify([...prefixes]),
        text,
      )
      .map((r): string => r.subject)
      .filter((s) => mentions(text, s))
    if (!terms.length || terms.length > 4) return
    return { query: { project: '', version: '', terms, transferOnly: true }, mentioned: [] }
  }
  // Assist disambiguation only along the same paths a server can verify.
  // A cache miss or a too-wide branch leaves the precondition unconfirmed.
  private conditions(query: KnowledgeQuery, text: string) {
    const seen = new Set<string>(),
      found = new Set<string>()
    let terms = query.terms
    for (let depth = 0; depth <= 2 && terms.length; depth++) {
      const rows = this.l.rows(
        `SELECT body FROM qualified_cache WHERE library=? AND project=? AND edition=?
         AND subject IN (SELECT value FROM json_each(?)) LIMIT 33`,
        this.l.library,
        query.project,
        query.version,
        JSON.stringify(terms),
      )
      if (rows.length > 32) return []
      for (const term of terms) seen.add(term)
      const next = new Set<string>()
      for (const row of rows) {
        const claim: Claim = JSON.parse(row.body)
        if (claim.condition && mentions(text, fold(claim.condition))) found.add(claim.condition)
        for (const name of claim.related.map(fold)) if (!seen.has(name)) next.add(name)
      }
      terms = [...next]
    }
    return [...found]
  }
  private exact(raw: string): KnowledgeQuery | undefined {
    if (!safeSource(raw)) return
    const text = fold(raw),
      lib = this.l.library
    const pairs = this.l.rows('SELECT DISTINCT project,edition FROM qualified_cache WHERE library=?', lib)
    const projects = new Set(pairs.filter((r) => mentions(text, r.project)).map((r) => r.project))
    // Unlabelled material is its own scope. Never guess a named scope.
    if (!projects.size && pairs.some((r) => r.project === '')) projects.add('')
    if (projects.size !== 1) return
    const editions = pairs.filter((r) => projects.has(r.project) && r.edition && mentions(text, r.edition))
    if (!editions.length && !/(?:\b[vr]\d+(?:\.\d+)*\b|\b\d+\.\d+\b|(?:版本|version)\s*\d+)/i.test(text))
      editions.push(...pairs.filter((r) => projects.has(r.project) && !r.edition))
    if (editions.length !== 1) return
    const { project, edition } = editions[0]
    const terms = this.l
      .rows(
        'SELECT DISTINCT subject FROM qualified_cache WHERE library=? AND project=? AND edition=?',
        lib,
        project,
        edition,
      )
      .map((r): string => r.subject)
      .filter((k) => mentions(text, k))
      .sort((a, b) => b.length - a.length)
    if (!terms.length) {
      const reverse = this.l
        .rows(
          `SELECT DISTINCT subject,json_extract(body,'$.value') AS value FROM qualified_cache WHERE library=? AND project=? AND edition=? AND json_extract(body,'$.kind')='definition'`,
          lib,
          project,
          edition,
        )
        .filter((r) => mentions(text, fold(r.value)))
      const names = [...new Set<string>(reverse.map((r) => r.subject))]
      if (names.length !== 1) return
      return { project, version: edition, terms: names, purpose: 'explain' }
    }
    if (terms.length > 4) return
    return { project, version: edition, terms }
  }
}
