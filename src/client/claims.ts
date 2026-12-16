import { randomUUID } from 'node:crypto'
import type { Personal } from './local.js'
import {
  changePage,
  claimKey,
  claimSchema,
  extractClaims,
  fold,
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
export class LocalClaims {
  constructor(private l: Personal) {
    l.db.exec(`CREATE TABLE IF NOT EXISTS scope_queue(
    request TEXT PRIMARY KEY,s TEXT NOT NULL REFERENCES sessions(s) ON DELETE CASCADE,library TEXT NOT NULL,
    digest TEXT NOT NULL,body TEXT NOT NULL,at INTEGER NOT NULL,state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS scope_due ON scope_queue(library,state,digest);
    CREATE TABLE IF NOT EXISTS scope_cache(library TEXT,id TEXT,rev INTEGER,body TEXT NOT NULL,
      project TEXT,edition TEXT,subject TEXT,digest TEXT,PRIMARY KEY(library,id));
    CREATE INDEX IF NOT EXISTS scope_entity ON scope_cache(library,project,edition,subject);
    CREATE INDEX IF NOT EXISTS scope_known ON scope_cache(library,digest);`)
  }
  stage(s: string, text: string, args: unknown, time?: number, previous?: string) {
    if (!this.l.autoExtract || this.l.privateMode(s) || !this.l.belongs(s)) return
    for (const c of extractClaims(text, args, previous)) {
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
      `SELECT q.request,q.body,q.at,q.s FROM scope_queue q JOIN sessions t USING(s) JOIN ownership w USING(s)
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
        ' FROM scope_queue q JOIN sessions t USING(s) WHERE t.private=0 AND q.library=? AND q.state IN ' +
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
        `SELECT DISTINCT body FROM scope_queue JOIN sessions USING(s)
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
  match(raw: string): KnowledgeQuery | undefined {
    if (!safeSource(raw)) return
    const text = fold(raw),
      lib = this.l.library
    const pairs = this.l.rows('SELECT DISTINCT project,edition FROM scope_cache WHERE library=?', lib)
    const projects = new Set(pairs.filter((r) => mentions(text, r.project)).map((r) => r.project))
    // Unlabelled material is its own scope. Never guess a named scope.
    if (!projects.size && pairs.some((r) => r.project === '')) projects.add('')
    if (projects.size !== 1) return
    const editions = pairs.filter((r) => projects.has(r.project) && r.edition && mentions(text, r.edition))
    if (!editions.length && !/\b[vr]?\d+(?:\.\d+)*\b/i.test(text))
      editions.push(...pairs.filter((r) => projects.has(r.project) && !r.edition))
    if (editions.length !== 1) return
    const { project, edition } = editions[0]
    const terms = this.l
      .rows(
        'SELECT DISTINCT subject FROM scope_cache WHERE library=? AND project=? AND edition=?',
        lib,
        project,
        edition,
      )
      .map((r): string => r.subject)
      .filter((k) => mentions(text, k))
      .sort((a, b) => b.length - a.length)
    if (!terms.length || terms.length > 4) return
    return { project, version: edition, terms }
  }
}
