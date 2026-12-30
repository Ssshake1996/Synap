import type { Personal } from './local.js'
import { shape, type Workflow } from './workflow.js'
import { forSharing } from '../shared/workflow.js'
import { initConcepts, saveDiscoveries, discoveryStats } from './concepts.js'
import { sha } from '../shared/method.js'
import { projection, type Digest, type decide } from './digest.js'
import { initObjects, updateObjects, positions } from './objects.js'
import { describeUsage, signature } from '../shared/usage.js'

const day = 86400000
const allowance = 60
type Decision = ReturnType<typeof decide>
const grades = {
  declaration: '声明待核对',
  hypothesis: '假设待验证',
  method: '方法待验证',
}
export const pendingStudy = `SELECT p.s FROM learning_progress p JOIN ownership w USING(s) JOIN sessions x USING(s)
 WHERE x.private=0 AND w.library=(SELECT v FROM kv WHERE k='library') AND p.state IN ('queued','retry','reading','budget')`

// Only a screened abstract note can be staged for the team. A progress row is also a short
// lease, so another desktop cannot charge a second call for the same window.
export class Study {
  constructor(private l: Personal) {
    l.db.exec(`
 CREATE TABLE IF NOT EXISTS learning_progress(
 s TEXT PRIMARY KEY REFERENCES sessions(s) ON DELETE CASCADE,
 cursor INTEGER NOT NULL DEFAULT -1, state TEXT NOT NULL DEFAULT 'queued',
 reason TEXT NOT NULL DEFAULT '', processed INTEGER NOT NULL DEFAULT 0,
 attempts INTEGER NOT NULL DEFAULT 0, retry INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS learning_notes(
 s TEXT NOT NULL REFERENCES learning_progress(s) ON DELETE CASCADE, fingerprint TEXT NOT NULL,
 grade TEXT NOT NULL, summary TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(s,fingerprint));
 CREATE TABLE IF NOT EXISTS learning_handled(
 s TEXT NOT NULL REFERENCES sessions(s) ON DELETE CASCADE, seq INTEGER NOT NULL,reason TEXT NOT NULL,PRIMARY KEY(s,seq));
 CREATE TABLE IF NOT EXISTS learning_receipts(
 s TEXT NOT NULL REFERENCES learning_progress(s) ON DELETE CASCADE, seq INTEGER NOT NULL, reason TEXT NOT NULL,
 PRIMARY KEY(s,seq));
 CREATE TABLE IF NOT EXISTS learning_budget(at INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS flows(
 s TEXT REFERENCES learning_progress(s) ON DELETE CASCADE, id TEXT NOT NULL, upto INTEGER NOT NULL,
 body TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(s,id));
 CREATE TABLE IF NOT EXISTS flow_sources(s TEXT NOT NULL,id TEXT NOT NULL, upto INTEGER NOT NULL,proof TEXT NOT NULL,
 PRIMARY KEY(s,id,upto), FOREIGN KEY(s,id) REFERENCES flows(s,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS flow_dependency ON flow_sources(s,upto);
 CREATE INDEX IF NOT EXISTS learning_due ON learning_progress(state,retry);
 CREATE TRIGGER IF NOT EXISTS learning_private AFTER UPDATE OF private ON sessions
 WHEN new.private=1 BEGIN DELETE FROM learning_progress WHERE s=new.s; DELETE FROM learning_handled WHERE s=new.s; END;
 `)
    initObjects(l)
    initConcepts(l)
  }
  remaining() {
    return Math.max(
      0,
      allowance - this.l.get('SELECT count(*) n FROM learning_budget WHERE at>?', Date.now() - day).n,
    )
  }
  available() {
    return this.remaining() > 0
  }
  reserve() {
    return this.l.tx(() => {
      this.l.run('DELETE FROM learning_budget WHERE at<=?', Date.now() - day)
      if (!this.available() || !this.l.autoExtract) return false
      this.l.run('INSERT INTO learning_budget VALUES(?)', Date.now())
      return true
    })
  }
  handled(s: string, seq: number, reason = 'handled') {
    this.l.run('INSERT OR REPLACE INTO learning_handled VALUES(?,?,?)', s, seq, reason)
  }
  progress(s: string) {
    return this.l.get('SELECT * FROM learning_progress WHERE s=?', s)
  }
  // Do not advance the transport cursor of an existing session.
  register(s: string, n: number) {
    this.l.register(s, n)
    this.l.run('INSERT OR IGNORE INTO learning_progress(s,updated) VALUES(?,?)', s, Date.now())
  }
  invalidate(s: string, upto: number) {
    this.l.tx(() => {
      const downstream = this.l.rows(
        'SELECT f.id,f.upto FROM flows f JOIN flow_sources a USING(s,id) WHERE f.s=? AND a.upto=?',
        s,
        upto,
      )
      for (const item of downstream) this.l.run('DELETE FROM flows WHERE s=? AND id=?', s, item.id)
      const dependent = downstream.map((x) => x.upto)
      const items = this.l.rows(
        `SELECT DISTINCT q.request,q.fingerprint,q.node FROM
       (SELECT s,fingerprint,upto FROM usage_origin UNION ALL SELECT s,fingerprint,seq FROM study_terms) u JOIN lead_queue q USING(s,fingerprint)
       WHERE s=? AND (upto=? OR upto IN (SELECT value FROM json_each(?))) AND q.state NOT IN('retired','held','invalid')`,
        s,
        upto,
        JSON.stringify(dependent),
      )
      for (const item of items) {
        this.l.run('INSERT OR IGNORE INTO usage_correction VALUES(?,?)', item.request, this.l.library)
        this.l.run("UPDATE lead_queue SET state='retired' WHERE request=?", item.request)
        if (item.node) this.l.leads.apply(item.node, 0)
      }
      this.l.run(
        `DELETE FROM learning_notes WHERE s=? AND fingerprint IN
       (SELECT fingerprint FROM study_terms WHERE s=? AND seq=?)
       AND NOT EXISTS (SELECT 1 FROM lead_queue q WHERE q.s=learning_notes.s AND q.fingerprint=learning_notes.fingerprint)
       AND NOT EXISTS (SELECT 1 FROM study_terms t WHERE t.s=learning_notes.s AND t.fingerprint=learning_notes.fingerprint AND seq<>?)`,
        s,
        s,
        upto,
        upto,
      )
      this.l.run('DELETE FROM study_clues WHERE s=? AND seq=?', s, upto)
      this.l.run('DELETE FROM study_terms WHERE s=? AND seq=?', s, upto)
      this.l.run('DELETE FROM role_mention WHERE s=? AND seq=?', s, upto)
    })
  }
  finish(
    s: string,
    cursor: number,
    next: number,
    r: Decision | undefined,
    reason: string,
    more: boolean,
    observedAt?: number,
    context?: { input: Digest; proof: string; flow?: Workflow; sources?: { upto: number; proof: string }[] },
  ) {
    this.l.tx(() => {
      const updated = Date.now()
      const changed = this.l.run(
        `UPDATE learning_progress SET cursor=?,state=?,reason=?,processed=processed+?,attempts=0,retry=0,updated=?
 WHERE s=? AND cursor=?`,
        next,
        more ? 'queued' : 'done',
        reason,
        r ? 1 : 0,
        updated,
        s,
        cursor,
      )
      if (!changed.changes) return
      if (next > cursor) this.l.run('INSERT OR IGNORE INTO learning_receipts VALUES(?,?,?)', s, next, reason)
      if (!r) return
      this.l.count('extractions')
      const p = context && projection(context.input)
      if (context?.flow && context.sources) {
        const f = context.flow
        f.trigger = context.input.temporal
        f.checks = [
          ...new Set([
            ...(r.discoveries?.checks.map((c) => c.detail.verify) ?? []),
            ...(r.patterns?.map((x) => x.usage.check) ?? []),
          ]),
        ]
        f.stop = [...new Set(r.patterns?.map((x) => x.usage.guard) ?? [])]
        const id = sha(JSON.stringify([s, next, context.proof]))
        this.l.run('INSERT INTO flows VALUES(?,?,?,?,?)', s, id, next, JSON.stringify(f), updated)
        for (const a of context.sources)
          this.l.run('INSERT INTO flow_sources VALUES(?,?,?,?)', s, id, a.upto, a.proof)
        const anchor = r.patterns?.find((x) => !x.usage.negative)
        if (
          anchor &&
          !f.partial &&
          f.steps.every((x) => x.status === 'returned') &&
          f.links.length &&
          f.links.every((e) => e.result === 'same')
        ) {
            const localShape = shape(f)
            const schema = localShape && forSharing(localShape)
          if (schema && JSON.stringify(schema).length <= 3500) anchor.usage.workflow = schema
        }
      }
      const bindings = p && positions(this.l, p)
      if (p) updateObjects(this.l, p.snapshots)
      const save = () => {
        if (context && !r.discoveries)
          this.l.run('INSERT OR IGNORE INTO study_metrics VALUES(?,?,0,0,0)', s, next)
        if (context && r.discoveries)
          saveDiscoveries(
            this.l,
            s,
            next,
            context.proof,
            r.discoveries,
            r.patterns ?? [],
            observedAt && Number.isSafeInteger(observedAt) && observedAt > 0 ? observedAt : null,
          )
      }
      if (r.patterns?.length && context && p) {
        const spellings = new Map([...p.hidden].map(([k, v]) => [v, sha(JSON.stringify([k]))]))
        const groups = r.patterns
        for (const [i, key] of context.input.goal.entries()) {
          const hash = spellings.get(key)
          if (hash) {
            const roles = groups.flatMap((x) =>
              (x.pairs ?? []).flatMap(([a, b]) => [
                ...(key === a
                  ? [
                      {
                        use: sha('use:' + signature(x.usage)),
                        role: x.usage.role,
                        peer: spellings.get(b),
                        side: 'from',
                      },
                    ]
                  : []),
                ...(key === b
                  ? [
                      {
                        use: sha('use:' + signature(x.usage)),
                        role: x.usage.peer,
                        peer: spellings.get(a),
                        side: 'to',
                      },
                    ]
                  : []),
              ]),
            )
            this.l.run(
              'INSERT OR REPLACE INTO role_mention VALUES(?,?,?,?,?,?)',
              s,
              next,
              i,
              hash,
              JSON.stringify(roles),
              bindings?.refs.get(key) ?? null,
            )
          }
        }
        for (const { usage } of groups) {
          const id = sha('use:' + signature(usage))
          const summary = describeUsage(usage)
          this.l.run(
            "INSERT OR IGNORE INTO learning_notes VALUES(?,?,'hypothesis',?,?)",
            s,
            id,
            summary,
            updated,
          )
          this.l.run(
            `INSERT INTO usage_origin VALUES(?,?,?,?,?) ON CONFLICT(s,fingerprint) DO UPDATE SET upto=excluded.upto,proof=excluded.proof,body=excluded.body
            WHERE EXISTS(SELECT 1 FROM lead_queue WHERE s=? AND fingerprint=? AND state IN ('retired','held'))`,
            s,
            id,
            next,
            context.proof,
            JSON.stringify(usage),
            s,
            id,
          )
          this.l.leads.stage(
            s,
            id,
            updated,
            observedAt && Number.isSafeInteger(observedAt) && observedAt > 0 ? observedAt : null,
          )
        }
        save()
        return
      }
      save()
      // An isolated test result belongs in the processing journal only.
      if (r.kind !== 'none' && r.kind !== 'verified') {
        const id = sha(JSON.stringify([r.kind, r.summary.normalize('NFKC').replace(/\s+/g, '')]))
        const inserted = this.l.run(
          'INSERT OR IGNORE INTO learning_notes VALUES(?,?,?,?,?)',
          s,
          id,
          r.kind,
          r.summary,
          updated,
        )
        this.l.leads.stage(
          s,
          id,
          updated,
          observedAt && Number.isSafeInteger(observedAt) && observedAt > 0 ? observedAt : null,
        )
        if (!inserted.changes) {
          this.l.run("UPDATE learning_progress SET reason='repeat' WHERE s=?", s)
          this.l.run("UPDATE learning_receipts SET reason='repeat' WHERE s=? AND seq=?", s, next)
        }
      }
    })
  }
  pending() {
    return this.l
      .rows(
        'SELECT p.* FROM learning_progress p WHERE s IN (' + pendingStudy + ') ORDER BY updated LIMIT 2048',
      )
      .map((r) => ({ text: '会话分析', code: sha(r.s).slice(0, 8), retry: r.retry, attempts: r.attempts }))
  }
  panel(limit: number, matches: (r: { text: string }) => boolean, search: boolean) {
    const from = ` FROM learning_notes n JOIN ownership w USING(s) JOIN sessions x USING(s) WHERE x.private=0 AND w.library=? AND NOT EXISTS (SELECT 1 FROM lead_queue q WHERE q.s=n.s AND q.fingerprint=n.fingerprint AND q.state IN ('held','retired','invalid'))`
    const entries = this.l
      .rows(
        'SELECT n.fingerprint,n.grade,n.summary,max(n.created) created' +
          from +
          ' GROUP BY n.fingerprint ORDER BY created DESC LIMIT ?',
        this.l.library,
        search ? 2048 : limit,
      )
      .map((r) => ({
        detail: undefined,
        code: r.fingerprint.slice(0, 8),
        text: grades[r.grade as keyof typeof grades] + ' · ' + r.summary,
        created: r.created,
        grade: r.grade,
      }))
      .filter(matches)
      .slice(0, limit)
    const rows = this.l
      .rows(
        `SELECT p.*, (SELECT count(*) FROM learning_notes n WHERE n.s=p.s) saved,
 (SELECT json_group_array(reason) FROM (SELECT reason FROM learning_receipts r WHERE r.s=p.s ORDER BY seq DESC LIMIT 6)) reasons
 FROM learning_progress p JOIN ownership w USING(s) JOIN sessions x USING(s)
 WHERE w.library=? AND x.private=0 ORDER BY updated DESC LIMIT 80`,
        this.l.library,
      )
      .map(({ s, state, reason, processed, saved, retry, updated, reasons }) => ({
        code: sha(s).slice(0, 8),
        state,
        reason,
        processed,
        saved,
        retry,
        updated,
        recent: JSON.parse(reasons) as string[],
      }))
    return {
      entries,
      total: this.l.get('SELECT count(distinct n.fingerprint) n' + from, this.l.library).n,
      history: {
        rows,
        discovery: discoveryStats(this.l),
        remaining: this.remaining(),
        allowance,
        scan: this.l.value('historyScan'),
      },
    }
  }
}
