import { extractClaims, learnArgs, reviewable } from '../shared/claims.js'
import { Leads } from './leads.js'
import { InvalidEvidence, type ExtractionLog, type Failure, type Stage } from './extraction-log.js'
import { Study, pendingStudy } from './study.js'
import { LocalClaims } from './claims.js'
import { decodeFrame, intents } from './frame.js'
import { windows } from './comparison.js'
import { foldChinese } from '../shared/language.js'
import { record, recent, groupFact } from './dashboard.js'
import { diagnosis } from './diagnosis.js'
import { recoveries, realTopic } from './recovery.js'
import { trialState, capture, sample } from './trial.js'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  describe,
  problems,
  fp,
  methodSchema,
  render,
  sha,
  type Batch,
  type Problem,
  type Published,
  type Method,
} from '../shared/method.js'
import {
  eligible,
  secret,
  messageText,
  observation,
  privateText,
  validated,
  type Event,
  type Extract,
  type Observation,
  type Route,
  type Input,
} from './observe.js'

import { startCall, decodeResult, auditTopic, type Call } from './tools.js'
import { project, auditSample, focus, statusPort } from './window.js'
type Turn = {
  extractionEpoch?: number
  skipped?: boolean
  skipThrough?: number
  observations: Observation[]
  calls: Record<string, Call>
  paired?: Record<string, true>
  ambiguous?: boolean
  last?: Problem
  topics: Problem[]
  route?: Route
  started?: number
  marker?: string
  port?: ReturnType<typeof statusPort>
  samples?: ReturnType<typeof sample>[]
}
function start(last?: Problem): Turn {
  return { observations: [], calls: {}, last, topics: [] }
}
const words = new Intl.Segmenter('zh-Hans', { granularity: 'word' })
function tokens(s: string) {
  return (
    foldChinese(s)
      .toLowerCase()
      .match(/\p{Script=Han}|[a-z0-9_]+/gu)
      ?.join(' ') ?? ''
  )
}
// FTS stores characters for substring recall. Query each word as an ordered phrase.
// Only allowlisted tokens reach MATCH, never raw punctuation or query operators.
function factQuery(text: string) {
  const terms: string[] = []
  for (const run of foldChinese(text).match(/\p{Script=Han}+|[a-zA-Z0-9_]+/gu) ?? []) {
    const pieces = [...words.segment(run)].map((p) => p.segment)
    // Small ICU builds may split a technical word into single characters.
    if (pieces.some((p) => p.length < 2)) terms.push(tokens(run))
    else terms.push(...pieces.map(tokens))
  }
  return terms.map((s) => '"' + s + '"').join(' AND ')
}
function matchesQuery(query: string) {
  const needle = foldChinese(query).toLowerCase()
  return (r: { text: string; topic?: string }) =>
    !needle ||
    foldChinese(r.text).toLowerCase().includes(needle) ||
    (!!r.topic && realTopic(r.topic).toLowerCase() === needle)
}
const asRow = (v: unknown) => v as any
export class Personal {
  db: DatabaseSync
  readonly installation: string
  readonly claims: LocalClaims
  readonly study: Study
  readonly leads: Leads
  private reading = new Map<string, unknown>()
  private latest = new Map<string, string>()
  // At most the immediately preceding completed user turn, for explicit
  // cross-turn references. Never serialized or restored from another session.
  private prior = new Map<string, string>()
  // Preview only. The durable path always rechecks the real event and turn outcome.
  checkDeclaration(s: string, raw: unknown) {
    const text = this.latest.get(s)
    if (!text || !this.autoExtract || this.privateMode(s) || !this.belongs(s)) return 'unavailable'
    const proposal = learnArgs.safeParse(raw)
    if (!proposal.success) return 'invalid'
    if (proposal.data.entries.length && !extractClaims(text, proposal.data, this.prior.get(s)).length)
      return reviewable(text, proposal.data, this.prior.get(s)) ? 'needs_review' : 'incomplete_source'
    return 'pending_source_check'
  }
  forgetInput(s: string) {
    this.reading.delete(s)
    this.prior.delete(s)
    this.latest.delete(s)
  }
  directoryHints() {
    return this.rows(
      "SELECT definition FROM family_cache WHERE library=? AND state IN('candidate','corroborated','verified') AND json_type(definition,'$.scope') IS NOT NULL ORDER BY (state='verified') DESC,(state='corroborated') DESC,rev DESC,id LIMIT 8",
      this.library,
    )
      .map((r) => JSON.parse(r.definition))
      .map(({ factor, measure, scope }) => [factor, measure, scope].filter(Boolean).join(' '))
      .filter(Boolean)
  }
  private working = false
  private cancel = new Map<string, AbortController>()
  constructor(
    file: string,
    private readonly failures?: ExtractionLog,
  ) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    this.db.function('synap_method', { deterministic: true }, (v) =>
      render(methodSchema.parse(JSON.parse(String(v)))),
    )
    this.db.function('synap_group', { deterministic: true }, (v) => groupFact(String(v)))
    this.db.function('synap_fold', { deterministic: true }, (v) => foldChinese(String(v)).toLowerCase())
    this.db.function('synap_words', { deterministic: true }, (v) => tokens(String(v)))
    // Rollback journal also works in hosts bundling older SQLite without the WAL reset fix.
    this.db.exec(`PRAGMA synchronous=FULL;PRAGMA busy_timeout=3000;PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(s TEXT PRIMARY KEY,seq INTEGER NOT NULL,private INTEGER DEFAULT 0,parent TEXT,pending TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS extraction_pauses(id INTEGER PRIMARY KEY,started INTEGER NOT NULL,ended INTEGER);
 CREATE TABLE IF NOT EXISTS evidence(s TEXT,topic TEXT,seq INTEGER,obs TEXT NOT NULL,PRIMARY KEY(s,topic,seq));
 CREATE TABLE IF NOT EXISTS tool_patterns(s TEXT,port TEXT,PRIMARY KEY(s,port));
 CREATE TABLE IF NOT EXISTS facts(s TEXT,hash TEXT,value TEXT,observed INTEGER,PRIMARY KEY(s,hash));
 CREATE VIRTUAL TABLE IF NOT EXISTS fact_fts USING fts5(words);
 CREATE TABLE IF NOT EXISTS issues(s TEXT,topic TEXT,upto INTEGER NOT NULL,done INTEGER DEFAULT -1,route TEXT,card TEXT,hash TEXT,blocked INTEGER DEFAULT 0,attempts INTEGER DEFAULT 0,retry INTEGER DEFAULT 0,PRIMARY KEY(s,topic));
 CREATE TABLE IF NOT EXISTS family_cache(library TEXT,id TEXT,rev INTEGER,state TEXT,definition TEXT,PRIMARY KEY(library,id));
 CREATE TABLE IF NOT EXISTS semantic_use(s TEXT PRIMARY KEY REFERENCES sessions(s) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS proof_queue(s TEXT REFERENCES sessions(s) ON DELETE CASCADE, hash TEXT, verdict TEXT, origin TEXT, id TEXT, revision INTEGER, PRIMARY KEY(s,hash));
 CREATE TABLE IF NOT EXISTS anchors(s TEXT,topic TEXT,id TEXT,revision INTEGER,PRIMARY KEY(s,topic));
 CREATE TABLE IF NOT EXISTS team(id TEXT PRIMARY KEY,revision INTEGER,topic TEXT,hash TEXT,card TEXT,seen INTEGER);
 CREATE INDEX IF NOT EXISTS team_topic ON team(topic,seen);
 CREATE INDEX IF NOT EXISTS team_hash ON team(hash);
 CREATE TABLE IF NOT EXISTS banned(hash TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS cooldowns(library TEXT,hash TEXT,until_ms INTEGER NOT NULL,PRIMARY KEY(library,hash));
 CREATE TABLE IF NOT EXISTS legacy_sessions(s TEXT PRIMARY KEY REFERENCES sessions(s) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS library_bans(library TEXT,hash TEXT,PRIMARY KEY(library,hash));
 CREATE TABLE IF NOT EXISTS outbox(request TEXT PRIMARY KEY,s TEXT,topic TEXT,hash TEXT,body TEXT,stamp INTEGER,state TEXT,kind TEXT,created INTEGER,target TEXT);
 CREATE INDEX IF NOT EXISTS outbox_state ON outbox(state,created);
 CREATE TABLE IF NOT EXISTS acknowledged(request TEXT PRIMARY KEY);
 INSERT OR IGNORE INTO acknowledged SELECT request FROM outbox WHERE kind='proposal' AND state IN ('published','merged');
 CREATE INDEX IF NOT EXISTS issue_hash ON issues(hash,blocked);
 CREATE INDEX IF NOT EXISTS queued_by_hash ON outbox(hash,state,kind);
 CREATE INDEX IF NOT EXISTS queued_by_target ON outbox(target);
 CREATE INDEX IF NOT EXISTS queued_by_base ON outbox(json_extract(body,'$.base.id'));
 CREATE TABLE IF NOT EXISTS counts(k TEXT PRIMARY KEY,n INTEGER);
 CREATE TABLE IF NOT EXISTS activity(n INTEGER PRIMARY KEY AUTOINCREMENT,library TEXT NOT NULL,s TEXT REFERENCES sessions(s) ON DELETE CASCADE,topic TEXT,reason TEXT NOT NULL,at INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS activity_recent ON activity(library,n);
 CREATE INDEX IF NOT EXISTS activity_session ON activity(s);
 CREATE TRIGGER IF NOT EXISTS cap_activity AFTER INSERT ON activity BEGIN
   DELETE FROM activity WHERE library=new.library AND n<=(SELECT n FROM activity WHERE library=new.library ORDER BY n DESC LIMIT 1 OFFSET 200);
 END;
 INSERT OR IGNORE INTO kv VALUES('library',coalesce((SELECT v FROM kv WHERE k='epoch'),''));
 CREATE TABLE IF NOT EXISTS ownership(s TEXT PRIMARY KEY REFERENCES sessions(s) ON DELETE CASCADE,library TEXT NOT NULL);
 INSERT OR IGNORE INTO ownership SELECT s,(SELECT v FROM kv WHERE k='library') FROM sessions;
 CREATE TRIGGER IF NOT EXISTS own_session AFTER INSERT ON sessions BEGIN
   INSERT INTO ownership VALUES(new.s,coalesce((SELECT library FROM ownership WHERE s=new.parent),(SELECT v FROM kv WHERE k='library')));
 END;
 CREATE TABLE IF NOT EXISTS destination(request TEXT PRIMARY KEY REFERENCES outbox(request) ON DELETE CASCADE, library TEXT NOT NULL);
 INSERT OR IGNORE INTO destination SELECT request,(SELECT v FROM kv WHERE k='library') FROM outbox;
 CREATE INDEX IF NOT EXISTS library_queue ON destination(library,request);
 CREATE TRIGGER IF NOT EXISTS own_delivery AFTER INSERT ON outbox BEGIN
   INSERT INTO destination VALUES(new.request,coalesce((SELECT library FROM ownership WHERE s=new.s),(SELECT v FROM kv WHERE k='library')));
 END;
 `)
    this.tx(() => {
      if (!this.rows('PRAGMA table_info(issues)').some((r) => r.name === 'observed_ms'))
        this.run('ALTER TABLE issues ADD COLUMN observed_ms INTEGER')
      if (!this.value('factIndexZh1')) {
        this.run('DELETE FROM fact_fts')
        this.run('INSERT INTO fact_fts(rowid,words) SELECT rowid,synap_words(value) FROM facts')
        this.set('factIndexZh1', '1')
      }
      if (!this.value('sharingV2')) {
        this.run('INSERT OR IGNORE INTO legacy_sessions SELECT s FROM sessions')
        if (this.value('private') === '1') {
          this.run('UPDATE sessions SET private=1')
          this.set('private', '0')
        }
        this.run('UPDATE issues SET blocked=1,done=upto WHERE s IN (SELECT s FROM sessions WHERE private=1)')
        this.run(
          "DELETE FROM outbox WHERE state='queued' AND (kind='report' OR s IN (SELECT s FROM sessions WHERE private=1))",
        )
        this.run('DELETE FROM activity WHERE s IN (SELECT s FROM sessions WHERE private=1)')
        this.set('sharingV2', '1')
      }
    })
    this.claims = new LocalClaims(this)
    this.study = new Study(this)
    this.leads = new Leads(this)
    this.installation = this.value('installation') || randomUUID()
    this.set('installation', this.installation)
  }
  get(sql: string, ...params: any[]) {
    return asRow(this.db.prepare(sql).get(...params))
  }
  rows(sql: string, ...params: any[]): any[] {
    return this.db.prepare(sql).all(...params)
  }
  run(sql: string, ...params: any[]) {
    return this.db.prepare(sql).run(...params)
  }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  value(k: string): string {
    return this.get('SELECT v FROM kv WHERE k=?', k)?.v || ''
  }
  set(k: string, v: string) {
    this.run('INSERT OR REPLACE INTO kv VALUES(?,?)', k, v)
  }
  count(k: string) {
    this.run('INSERT INTO counts VALUES(?,1) ON CONFLICT(k) DO UPDATE SET n=n+1', k)
  }
  seq(s: string): number | undefined {
    return this.get('SELECT seq FROM sessions WHERE s=?', s)?.seq
  }
  get library(): string {
    return this.value('library')
  }
  belongs(s: string) {
    const owner = this.get('SELECT library FROM ownership WHERE s=?', s)
    return !owner || owner.library === this.library
  }
  // A restore may change the feed epoch without changing library identity.
  bind(team: string, options?: { url: string; transfer?: boolean }) {
    if (!options && team === this.library) return
    this.tx(() => {
      const before = this.library
      if (before && before !== team && options?.transfer === undefined) throw Error('library changed')
      if (options) this.set('service', options.url)
      if (before === team) return
      if (!before) {
        this.run("UPDATE ownership SET library=? WHERE library=''", team)
        this.run("UPDATE scope_queue SET library=? WHERE library=''", team)
        this.run("UPDATE usage_correction SET library=? WHERE library=''", team)
        this.run("UPDATE destination SET library=? WHERE library=''", team)
        this.run("UPDATE activity SET library=? WHERE library=''", team)
      } else {
        this.run('DELETE FROM library_bans WHERE library=?', before)
        this.run('INSERT OR IGNORE INTO library_bans SELECT ?, hash FROM banned', before)
        this.run('DELETE FROM banned')
        this.run('INSERT INTO banned SELECT hash FROM library_bans WHERE library=?', team)
        for (const k of ['epoch', 'through', 'lastSync', 'receiptOffset', 'trial', 'cold']) this.set(k, '')
        this.run('DELETE FROM team')
        this.run('DELETE FROM anchors')
        if (options?.transfer) {
          const cards = this.rows(
            `SELECT i.* FROM issues i JOIN sessions s ON s.s=i.s
            JOIN ownership w ON w.s=s.s WHERE w.library=? AND s.private=0 AND i.blocked=0 AND i.hash IS NOT NULL AND i.card IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM banned WHERE hash=i.hash)
            AND NOT EXISTS(SELECT 1 FROM issues x JOIN ownership w2 ON w2.s=x.s WHERE w2.library=w.library AND x.hash=i.hash AND x.blocked=1)
            AND NOT EXISTS(SELECT 1 FROM outbox o JOIN destination d ON d.request=o.request
              WHERE d.library=? AND o.hash=i.hash AND o.kind='proposal')
            GROUP BY i.hash`,
            before,
            team,
          )
          for (const i of cards) {
            const request = this.queue(i.s, i.topic, i.upto, 'proposal', i.hash, {
              method: methodSchema.parse(JSON.parse(i.card)),
            })
            this.run('UPDATE destination SET library=? WHERE request=?', team, request)
          }
        }
      }
      this.set('library', team)
      if (!this.value('origin:' + team)) this.set('origin:' + team, before ? randomUUID() : this.installation)
    })
  }
  get origin() {
    return this.value('origin:' + this.library) || this.installation
  }
  legacy(s: string) {
    return !!this.get('SELECT 1 FROM legacy_sessions WHERE s=?', s)
  }
  privateMode(s: string) {
    return this.value('private') === '1' || !!this.get('SELECT private FROM sessions WHERE s=?', s)?.private
  }
  reportFailure(f: Failure) {
    if (!this.failures) return
    try {
      if (f.session ? this.privateMode(f.session) || !this.belongs(f.session) : this.value('private') === '1')
        return
      this.failures.write(f)
    } catch {
      /* fail closed if the privacy check itself is unavailable */
    }
  }
  // A pause also fences delayed DSH events and results from older extraction batches.
  private extractionState(): { id: number; ended: number | null } {
    return this.get('SELECT id,ended FROM extraction_pauses ORDER BY id DESC LIMIT 1') ?? { id: 0, ended: 0 }
  }
  get autoExtract() {
    return this.extractionState().ended !== null
  }
  setAutoExtract(enabled: boolean) {
    this.tx(() => {
      if (enabled === this.autoExtract) return
      if (enabled) this.run('UPDATE extraction_pauses SET ended=? WHERE ended IS NULL', Date.now())
      else {
        this.run('INSERT INTO extraction_pauses(started) VALUES(?)', Date.now())
        this.run("UPDATE study_replay SET state='failed' WHERE state='queued'")
      }
    })
    if (!enabled) {
      this.reading.clear()
      this.prior.clear()
      this.latest.clear()
      this.cancelExtraction()
    }
  }
  cancelExtraction() {
    for (const c of this.cancel.values()) c.abort()
  }
  // A gap can finish replaying after the switch is back on, including events without a timestamp.
  skipThrough(s: string, seq: number) {
    this.run(
      "UPDATE sessions SET pending=json_set(pending,'$.skipThrough',?) WHERE s=? AND seq<? AND coalesce(json_extract(pending,'$.skipThrough'),-1)<?",
      seq,
      s,
      seq,
      seq,
    )
  }
  register(s: string, first = 0, parent?: string) {
    // Unobserved ancestry must not leak an inherited private prefix.
    const unknownParent = !!parent && (this.seq(parent) === undefined || this.privateMode(parent))
    this.run(
      'INSERT OR IGNORE INTO sessions(s,seq,parent,pending,private) VALUES(?,?,?,?,?)',
      s,
      first - 1,
      parent ?? null,
      JSON.stringify(start()),
      +unknownParent,
    )
  }
  protect(s: string) {
    this.register(s)
    const affected = this.rows(
      'WITH RECURSIVE tree(s) AS (SELECT ? UNION SELECT sessions.s FROM sessions JOIN tree ON sessions.parent=tree.s) SELECT * FROM tree',
      s,
    )
    for (const row of affected) {
      this.forgetInput(row.s)
      this.run('DELETE FROM scope_queue WHERE s=?', row.s)
      this.run('DELETE FROM activity WHERE s=?', row.s)
      this.run('DELETE FROM anchors WHERE s=?', row.s)
      this.run("DELETE FROM evidence WHERE s=? AND topic IN ('@tools','toolStatus')", row.s)
      this.run('DELETE FROM tool_patterns WHERE s=?', row.s)
      this.run('DELETE FROM proof_queue WHERE s=?', row.s)
      this.run('DELETE FROM role_mention WHERE s=?', row.s)
      this.cancel.get(row.s)?.abort()
      this.run('UPDATE sessions SET private=1 WHERE s=?', row.s)
      this.run("DELETE FROM outbox WHERE s=? AND state='queued'", row.s)
      this.run('UPDATE issues SET done=upto,blocked=1 WHERE s=?', row.s)
    }
  }
  toggle(on: boolean) {
    this.tx(() => {
      this.set('private', on ? '1' : '0')
      if (on) this.set('trial', '')
      if (on) for (const r of this.rows('SELECT s FROM sessions WHERE private=0')) this.protect(r.s)
    })
  }
  ingest(s: string, e: Event, route?: Route) {
    this.register(s)
    const row = this.get('SELECT * FROM sessions WHERE s=?', s)
    if (e.seq <= row.seq) return
    if (e.seq !== row.seq + 1) throw Error('event gap')
    const p: Turn = JSON.parse(row.pending),
      d = e.data || {}
    this.tx(() => {
      if (this.value('private') === '1' && !row.private) this.protect(s)
      if (
        ['turn/start', 'user/message', 'assistant/message', 'tool/call', 'tool/result', 'turn/end'].includes(
          e.type,
        )
      ) {
        const state = this.extractionState()
        p.extractionEpoch ??= state.id
        if (
          state.ended === null ||
          state.id !== p.extractionEpoch ||
          e.seq <= (p.skipThrough ?? -1) ||
          (e.time !== undefined &&
            e.time < state.ended &&
            this.get('SELECT 1 FROM extraction_pauses WHERE started<=? AND ended>? LIMIT 1', e.time, e.time))
        )
          p.skipped = true
      }
      if (e.type === 'assistant/message' || e.type === 'user/message') delete p.port
      if (e.type === 'user/message' && d.source?.kind === 'user') {
        this.reading.delete(s)
        const text = messageText(d)
        if (this.legacy(s) && privateText(text)) this.protect(s)
        if (p.marker) p.ambiguous = true
        p.started = e.time
        p.marker = text.match(/#synap-[a-f0-9]{8}-[AB]\b/)?.[0]
        if (!p.skipped) {
          p.observations.push(observation(text, 'goal', e.seq))
          if (!this.privateMode(s) && !secret(text) && text.length <= 16384) this.latest.set(s, text)
          else this.latest.delete(s)
        }
      }
      if (
        e.type === 'tool/call' &&
        (d.name === 'synap_learn' || d.name === 'synap_review') &&
        !p.skipped &&
        !p.marker &&
        !this.privateMode(s)
      ) {
        let args = d.arguments
        if (typeof args === 'string')
          try {
            args = JSON.parse(args)
          } catch {
            args = null
          }
        const text = this.latest.get(s)
        const candidate = this.reading.get(s)
        this.reading.delete(s)
        if (text) {
          const previous = this.prior.get(s)
          if (d.name === 'synap_learn') {
            if (reviewable(text, args, previous)) this.reading.set(s, learnArgs.parse(args))
            else this.claims.stage(s, text, args, e.time, previous)
          } else if (candidate) this.claims.stage(s, text, candidate, e.time, previous, args)
        }
      }
      if (
        e.type === 'tool/call' &&
        d.name === 'synap_context' &&
        !p.skipped &&
        !p.marker &&
        !this.privateMode(s)
      ) {
        let args = d.arguments
        if (typeof args === 'string') {
          try {
            args = JSON.parse(args)
          } catch {
            args = null
          }
        }
        const frame = decodeFrame(args)
        const o = p.observations.findLast((x) => x.role === 'goal')
        if (frame && o) {
          const goals = intents(frame)
          o.topic = [
            ...new Set([...goals.map((g) => g.problem), ...(frame.correction ? [frame.correction] : [])]),
          ]
          o.action = [...new Set(goals.flatMap((g) => g.actions))]
          if (frame.correction) {
            o.result = ['correction']
            o.topic = [frame.correction]
          }
          p.topics = [...new Set([...p.topics, ...o.topic])]
          const lines = this.latest.get(s)?.split(/\r?\n/)
          for (const n of frame.factLines ?? []) {
            const line = lines?.[n - 1]?.trim()
            if (line && line.length <= 320 && !secret(line) && !privateText(line)) this.fact(s, line)
          }
          // The agent may retrieve before declaring. Retain this turn's source until turn/end.
        } else this.count('invalidFrames')
      }
      if (!p.skipped && e.type === 'assistant/message' && !d.interrupted) {
        const o = observation(messageText(d.message), 'summary', e.seq)
        p.observations.push(o)
      }
      if (
        e.type === 'tool/call' &&
        !/synap|knowledge_(search|get|related|report|plan|hypotheses|verify)/i.test(d.name)
      ) {
        if (
          typeof d.callId === 'string' &&
          d.callId.length &&
          Number.isInteger(d.turn) &&
          Number.isInteger(d.step)
        ) {
          const k = JSON.stringify([d.turn, d.step, d.callId])
          if (p.calls[k] || p.paired?.[sha(k)]) {
            p.ambiguous = true
            delete p.port
          } else p.calls[k] = startCall(e.seq, d)
        }
      }
      if (e.type === 'tool/result' && e.surfaceOp?.op !== 'replace') {
        const key = JSON.stringify([d.turn, d.step, d.message?.toolCallId])
        const call = p.calls[key]
        if (p.paired?.[sha(key)]) {
          p.ambiguous = true
          delete p.port
        }
        if (call) {
          p.paired ??= {}
          p.paired[sha(key)] = true
          const { o, text, exit, error } = decodeResult(call, d, e.seq)
          // A tool can still trigger recall or an explicitly authorized check during a pause.
          if (!p.skipped) p.observations.push(o)
          if (!p.ambiguous && !p.marker && !this.privateMode(s)) p.port ??= statusPort(o.trace)
          if (p.marker && call.action.includes('assert') && o.outcome?.family === 'tests') {
            p.samples ??= []
            p.samples.push(sample(text, exit, error, e.seq))
          }
          delete p.calls[key]
        }
      }
      if (e.type === 'request/header')
        p.route = { provider: d.header?.config?.provider, model: d.header?.config?.model }
      let next = p
      if (e.type === 'turn/end') {
        const completed = (d.reason?.kind ?? d.reason) === 'completed'
        const finished = !p.skipped && !p.marker && !p.ambiguous && completed && !Object.keys(p.calls).length
        this.reading.delete(s)
        if (!this.privateMode(s)) {
          if (p.skipped) this.study.handled(s, e.seq, 'paused')
          // A live declaration does not cover all the checks in the same turn.
        }
        this.claims.finish(s, finished)
        const message = this.latest.get(s)
        this.prior.delete(s)
        if (
          finished &&
          message &&
          message.length <= 1024 &&
          this.autoExtract &&
          this.belongs(s) &&
          !this.privateMode(s)
        ) {
          if (this.prior.size >= 64) this.prior.delete(this.prior.keys().next().value!)
          this.prior.set(s, message)
        }
        this.latest.delete(s)
        if (
          !p.ambiguous &&
          p.marker &&
          p.samples?.length === 1 &&
          completed &&
          !Object.keys(p.calls).length
        ) {
          const row = p.samples[0]
          if (row && p.started && e.time) row.ms = e.time - p.started
          capture(this, s, p.marker, row)
        }
        if (p.skipped || p.marker || p.ambiguous || Object.keys(p.calls).length || !completed) {
          // An interrupted turn can hide an unobserved mutation. Don't bridge its timeline.
          this.run("DELETE FROM evidence WHERE s=? AND topic='@tools'", s)
        }
        const topic =
          !p.skipped && !p.marker ? this.finish(s, p, e.seq, route || p.route, completed, e.time) : undefined
        next = start(p.skipped ? undefined : (topic ?? p.last))
        next.route = route || p.route
      }
      if (p.skipThrough !== undefined && p.skipThrough > e.seq) next.skipThrough = p.skipThrough
      else delete next.skipThrough
      this.run('UPDATE sessions SET seq=?,pending=? WHERE s=?', e.seq, JSON.stringify(next), s)
    })
  }
  private fact(s: string, fact: string) {
    const row = this.get(
      'INSERT INTO facts VALUES(?,?,?,?) ON CONFLICT(s,hash) DO UPDATE SET observed=excluded.observed RETURNING rowid',
      s,
      sha(fact),
      fact,
      Date.now(),
    )
    this.run('INSERT OR REPLACE INTO fact_fts(rowid,words) VALUES(?,?)', row.rowid, tokens(fact))
  }
  private finish(
    s: string,
    p: Turn,
    seq: number,
    route: Route | undefined,
    complete: boolean,
    time?: number,
  ) {
    if (
      !complete ||
      p.ambiguous ||
      Object.keys(p.calls).length ||
      this.privateMode(s) ||
      !p.observations.some((o) => o.role === 'goal')
    )
      return
    const obs = p.observations
    const tools = obs.filter((o) => o.role === 'tool' && o.trace)
    const store = (topic: string, list: Observation[]) => {
      for (const o of list)
        this.run('INSERT OR IGNORE INTO evidence VALUES(?,?,?,?)', s, topic, o.source, JSON.stringify(o))
    }
    const schedule = (topic: string, list: Observation[]) => {
      store(topic, list)
      this.run(
        `INSERT INTO issues(s,topic,upto,route,observed_ms) VALUES(?,?,?,?,?) ON CONFLICT(s,topic) DO UPDATE SET upto=excluded.upto,route=excluded.route,observed_ms=excluded.observed_ms,retry=0,attempts=0`,
        s,
        topic,
        seq,
        JSON.stringify(route || {}),
        typeof time === 'number' && Number.isSafeInteger(time) && time > 0
          ? Math.min(Date.now(), time)
          : Date.now(),
      )
    }
    let handled = new Set<number>()
    if (tools.length) {
      // Neutral calls are local context only. Never copy a query result into a business topic.
      store('@tools', tools)
      this.run(
        "DELETE FROM evidence WHERE s=? AND topic='@tools' AND seq IN (SELECT seq FROM evidence WHERE s=? AND topic='@tools' ORDER BY seq DESC LIMIT -1 OFFSET 320)",
        s,
        s,
      )
      // Keep up to 320 recent events for open target checks, trimming older unrelated queries first.
      this.run(
        "DELETE FROM evidence WHERE s=? AND topic='@tools' AND json_extract(obs,'$.trace.operation') IN ('query','reference') AND seq IN (SELECT seq FROM evidence WHERE s=? AND topic='@tools' ORDER BY seq DESC LIMIT -1 OFFSET 80)",
        s,
        s,
      )
      const history = this.rows("SELECT obs FROM evidence WHERE s=? AND topic='@tools' ORDER BY seq", s).map(
        (r) => JSON.parse(r.obs),
      )
      for (const [key, list] of windows(history, tools[0].source)) {
        this.run('DELETE FROM evidence WHERE s=? AND topic=?', s, key)
        const prior = this.get('SELECT hash,card FROM issues WHERE s=? AND topic=?', s, key)
        if (
          list?.length &&
          (!prior?.card || JSON.parse(prior.card).pattern.direction === list[0].comparison!.direction)
        )
          schedule(key, list)
        else {
          if (prior?.hash && list) this.proof(s, prior.hash, 'refutes')
          else if (prior?.hash)
            this.run("DELETE FROM proof_queue WHERE s=? AND hash=? AND verdict='supports'", s, prior.hash)
          this.run('UPDATE issues SET upto=?,done=?,blocked=1 WHERE s=? AND topic=?', seq, seq, s, key)
          this.run("DELETE FROM outbox WHERE s=? AND topic=? AND state='queued' AND kind='proposal'", s, key)
          this.count(list ? 'counterexamples' : 'unstableTrials')
        }
      }
      if (tools.some((t) => t.trace?.operation === 'unknown')) this.count('capabilityGaps')
      const sample = diagnosis(history, tools[0].source)
      if (
        sample &&
        !this.get("SELECT 1 FROM issues WHERE s=? AND topic='@diagnosis:config' AND card IS NOT NULL", s)
      ) {
        this.run("DELETE FROM evidence WHERE s=? AND topic='@diagnosis:config'", s)
        schedule('@diagnosis:config', sample)
      }
      const cases = recoveries(history, tools[0].source)
      handled = cases.handled
      for (const [k, n] of cases.conflicts) {
        const prior = this.get('SELECT hash,blocked FROM issues WHERE s=? AND topic=?', s, k)
        if (!prior) continue
        // Invalidate late model replies and stop unsent proposals on the first contradiction.
        this.run('UPDATE issues SET upto=?,done=? WHERE s=? AND topic=?', seq, seq, s, k)
        this.run("DELETE FROM outbox WHERE s=? AND topic=? AND state='queued' AND kind='proposal'", s, k)
        if (!prior.hash || prior.blocked) continue
        if (n === 2) {
          this.run('UPDATE issues SET blocked=1 WHERE s=? AND topic=?', s, k)
          record(this, 'withdrawn', s, k)
        }
      }
      for (const [k, list] of cases.windows) {
        this.run('DELETE FROM evidence WHERE s=? AND topic=?', s, k)
        schedule(k, list)
      }
      const used = new Set<string>(
        this.rows('SELECT port FROM tool_patterns WHERE s=?', s).map((r) => r.port),
      )
      const audit = auditSample(history, tools[0].source, used)
      if (audit) {
        for (const b of audit.ports) this.run('INSERT OR IGNORE INTO tool_patterns VALUES(?,?)', s, b)
        schedule(auditTopic, audit.sample)
      }
    }
    const topic = p.topics[0] || p.last || tools.find((o) => o.topic.length)?.topic[0]
    if (!topic) return
    const keys = new Set([topic, ...p.topics, ...tools.flatMap((o) => o.topic)])
    for (const key of keys) {
      const subset = obs.filter((o) => {
        if (o.role === 'tool')
          return !handled.has(o.source) && o.topic.includes(key) && o.trace?.target !== 'unverified'
        if (key === auditTopic)
          return o.role === 'goal' && o.topic.includes(key) && o.result.includes('correction')
        return (
          o.topic.includes(key) ||
          (!o.topic.length &&
            key === topic &&
            o.role === 'goal' &&
            o.result.some((k) => k === 'verified' || k === 'correction'))
        )
      })
      if (
        !subset.some(
          (o) =>
            o.role === 'tool' ||
            (o.role === 'goal' && o.result.some((k) => k === 'verified' || k === 'correction')),
        )
      )
        continue
      schedule(key, subset)
    }
    return topic
  }

  pendingPort(s: string): ReturnType<typeof statusPort> {
    const port = this.get(
      "SELECT json_extract(pending,'$.port') AS port FROM sessions WHERE s=? AND private=0 AND json_extract(pending,'$.marker') IS NULL AND json_extract(pending,'$.calls')='{}'",
      s,
    )?.port
    return port === 'textConflict' || port === 'silentError' ? port : undefined
  }
  anchor(s: string, topic: Problem, methods: Published[]) {
    this.run('DELETE FROM anchors WHERE s=? AND topic=?', s, topic)
    if (methods.length === 1)
      this.run('INSERT INTO anchors VALUES(?,?,?,?)', s, topic, methods[0].id, methods[0].revision)
  }
  private proof(s: string, hash: string, verdict: 'supports' | 'refutes') {
    const row = this.base(hash)
    if (verdict === 'refutes' && !row) {
      this.run('DELETE FROM proof_queue WHERE s=? AND hash=?', s, hash)
      return
    }
    const assisted = !!this.get('SELECT 1 FROM semantic_use WHERE s=?', s)
    this.run(
      'INSERT OR REPLACE INTO proof_queue VALUES(?,?,?,?,?,?)',
      s,
      hash,
      verdict,
      assisted ? 'assisted' : 'independent',
      row?.id ?? null,
      row?.revision ?? null,
    )
  }
  private base(hash: string) {
    return this.get('SELECT id,revision FROM team WHERE hash=?', hash)
  }
  // On upgrade reconcile legacy sets with a timed snapshot, once per library.
  timedSnapshot() {
    if (this.value('timed:' + this.library)) return
    this.tx(() => {
      this.run('DELETE FROM banned')
      this.run('DELETE FROM library_bans WHERE library=?', this.library)
      this.set('epoch', '')
      this.set('timed:' + this.library, '1')
    })
  }
  expireCooldowns() {
    const now = Date.now()
    if (!this.get('SELECT 1 FROM cooldowns WHERE library=? AND until_ms<=? LIMIT 1', this.library, now))
      return
    this.tx(() => {
      this.run(
        'DELETE FROM banned WHERE hash IN (SELECT hash FROM cooldowns WHERE library=? AND until_ms<=?)',
        this.library,
        now,
      )
      this.run(
        'DELETE FROM library_bans WHERE library=? AND hash IN (SELECT hash FROM cooldowns WHERE library=? AND until_ms<=?)',
        this.library,
        this.library,
        now,
      )
      this.run('DELETE FROM cooldowns WHERE library=? AND until_ms<=?', this.library, now)
    })
  }
  discardRejectedEvidence(request: string) {
    // Only forget the rejected proof, never a newer verification awaiting extraction.
    const issue = this.get(
      `SELECT i.s,i.topic FROM issues i JOIN outbox o ON o.s=i.s AND o.topic=i.topic AND o.hash=i.hash AND o.stamp=i.upto WHERE o.request=? AND o.kind='proposal' AND o.state='queued'`,
      request,
    )
    if (issue) this.forgetProof(issue.s, issue.topic)
  }
  private forgetProof(s: string, topic: string) {
    this.cancel.get(s)?.abort()
    this.run('DELETE FROM evidence WHERE s=? AND topic=?', s, topic)
    this.run('UPDATE issues SET done=upto,card=NULL,hash=NULL,blocked=1 WHERE s=? AND topic=?', s, topic)
  }
  private queue(
    s: string,
    topic: string,
    seq: number,
    kind: 'proposal',
    hash: string,
    payload: { method: Method },
  ) {
    const request = randomUUID()
    this.run(
      "INSERT INTO outbox VALUES(?,?,?,?,?,?,'queued',?,?,NULL)",
      request,
      s,
      topic,
      hash,
      JSON.stringify({
        ...payload,
        verifiedAt:
          this.get('SELECT observed_ms FROM issues WHERE s=? AND topic=? AND upto=?', s, topic, seq)
            ?.observed_ms ?? 0,
      }),
      seq,
      kind,
      Date.now(),
    )
    return request
  }
  async drain(
    extract: Extract,
    // Optional local inspection only. Never put event positions in the model's Input.
    inspectWindow?: (topic: Problem, sources: number[], selected: boolean, repair: boolean) => void,
    idle: () => boolean = () => true,
    maxCalls = 8,
  ) {
    if (this.working) return
    this.expireCooldowns()
    const epoch = this.extractionState()
    if (epoch.ended === null) return
    this.working = true
    try {
      const jobs = this.rows(
        "SELECT i.* FROM issues i JOIN ownership w ON i.s=w.s WHERE w.library=(SELECT v FROM kv WHERE k='library') AND upto>done AND retry<=? ORDER BY retry,upto LIMIT 48",
        Date.now(),
      )
      for (const j of jobs) {
        if (!idle() || this.extractionState().id !== epoch.id) break
        const { s, topic, upto } = j
        if (this.privateMode(s)) continue
        const rows: Observation[] = this.rows(
          'SELECT obs FROM evidence WHERE s=? AND topic=? AND seq<=? ORDER BY seq DESC LIMIT 40',
          s,
          topic,
          upto,
        )
          .reverse()
          .map((r) => JSON.parse(r.obs))
        // Pre-1.1 pending observations lack target bindings. Keep them local but don't infer new outcomes from them.
        const repair = topic.startsWith('@repair:')
        const diagnostic = topic === '@diagnosis:config'
        const comparison = topic.startsWith('@comparison:')
        const list =
          comparison || repair || diagnostic
            ? rows
            : focus(
                rows.filter((o) => o.role !== 'tool' || !!o.trace),
                j.done,
                topic,
              )
        const delta = list.findIndex((x) => x.source > j.done)
        // A recall is a reference, never an observation. Require fresh explicit counterevidence
        // before attributing a revision to a method from another installation.
        const anchor =
          !j.card && list.slice(delta).some((o) => o.role === 'goal' && o.result.includes('correction'))
            ? this.get(
                'SELECT t.card,t.hash FROM anchors a JOIN team t ON a.id=t.id AND a.revision=t.revision WHERE a.s=? AND a.topic=?',
                s,
                topic,
              )
            : null
        const previous = j.card || anchor?.card ? methodSchema.parse(JSON.parse(j.card || anchor.card)) : null
        const selected = delta >= 0 && (comparison || repair || diagnostic || eligible(list, delta, previous))
        inspectWindow?.(
          realTopic(topic),
          list.map((o) => o.source),
          selected,
          repair,
        )
        if (!selected) {
          // Keep incomplete evidence available to a future turn even when no model call is warranted.
          this.tx(() => {
            this.run('UPDATE issues SET done=? WHERE s=? AND topic=?', upto, s, topic)
            record(this, 'insufficient', s, topic)
          })
          continue
        }
        if (maxCalls-- <= 0) break
        const started = Date.now()
        let stage: Stage = 'prepare'
        const controller = new AbortController()
        this.cancel.set(s, controller)
        try {
          const input: Input = {
            topic: realTopic(topic),
            previous,
            ...(comparison
              ? { mode: 'comparison' as const }
              : repair
                ? { mode: 'recovery' as const }
                : diagnostic
                  ? { mode: 'diagnosis' as const }
                  : {}),
            newFrom: delta,
            evidence: project(list),
          }
          const route = JSON.parse(j.route)
          stage = 'model'
          const raw = await extract(
            input,
            route,
            AbortSignal.any([controller.signal, AbortSignal.timeout(90000)]),
          )
          stage = raw == null ? 'parse' : 'validate'
          const result = validated(input, raw)
          if (
            controller.signal.aborted ||
            this.extractionState().id !== epoch.id ||
            this.privateMode(s) ||
            this.get('SELECT upto FROM issues WHERE s=? AND topic=?', s, topic)?.upto !== upto
          )
            continue
          stage = 'write'
          this.tx(() => {
            this.run('UPDATE issues SET done=?,attempts=0 WHERE s=? AND topic=?', upto, s, topic)
            this.count('extractions')
            if (result.op === 'none' || result.op === 'support')
              return record(this, result.op === 'none' ? 'noMethod' : 'supported', s, topic)
            // Process other concept evidence once via the independent idle cursor.
            const priorHash = j.hash || anchor?.hash
            if (result.op === 'withdraw') {
              record(this, 'withdrawn', s, topic)
              this.run('UPDATE issues SET blocked=1,hash=? WHERE s=? AND topic=?', priorHash, s, topic)
              this.run("DELETE FROM outbox WHERE s=? AND topic=? AND state='queued'", s, topic)
              return
            }
            const m = result.method!
            const h = fp(m)
            if (j.hash === h) {
              // A fresh local verification can clear an unsent contradiction.
              if (
                (repair || comparison) &&
                !j.blocked &&
                !this.base(h) &&
                !this.get('SELECT 1 FROM banned WHERE hash=?', h) &&
                !this.get(
                  'SELECT 1 FROM outbox o JOIN destination d ON o.request=d.request WHERE d.library=? AND o.s=? AND o.hash=?',
                  this.library,
                  s,
                  h,
                )
              ) {
                this.queue(s, topic, upto, 'proposal', h, { method: m })
                this.count('reverified')
                record(this, 'rechecked', s, topic)
              } else record(this, 'unchanged', s, topic)
              return
            }
            const blocked = !!this.get('SELECT 1 FROM banned WHERE hash=?', h)
            this.run(
              'UPDATE issues SET card=?,hash=?,blocked=? WHERE s=? AND topic=?',
              JSON.stringify(m),
              h,
              +blocked,
              s,
              topic,
            )
            this.run(
              "DELETE FROM outbox WHERE s=? AND topic=? AND state='queued' AND kind='proposal'",
              s,
              topic,
            )
            const known = this.base(h)
            record(
              this,
              blocked ? 'banned' : known ? 'exists' : result.op === 'revise' ? 'revised' : 'created',
              s,
              topic,
            )
            if (comparison && !blocked) this.proof(s, h, 'supports')
            if (blocked) this.forgetProof(s, topic)
            else if (!known) this.queue(s, topic, upto, 'proposal', h, { method: m })
          })
        } catch (error) {
          if (!controller.signal.aborted && this.extractionState().id === epoch.id) {
            if (
              this.get('SELECT upto FROM issues WHERE s=? AND topic=?', s, topic)?.upto !== upto ||
              this.privateMode(s)
            )
              continue
            if (error instanceof InvalidEvidence) stage = 'validate'
            const rejected = stage === 'parse' || stage === 'validate'
            const failure = {
              source: 'live' as const,
              session: s,
              seq: upto,
              started,
              stage,
              error,
              attempt: j.attempts + 1,
            }
            if (rejected && j.attempts >= 1) {
              this.reportFailure({ ...failure, action: 'quarantine' })
              record(this, 'invalid', s, topic)
              this.run(
                'UPDATE issues SET done=upto,attempts=0,retry=0 WHERE s=? AND topic=? AND upto=?',
                s,
                topic,
                upto,
              )
              this.count('invalidOutput')
              continue
            }
            const retryAt = Date.now() + Math.min(900000, 5000 * 2 ** Math.min(8, j.attempts))
            this.reportFailure({ ...failure, action: 'retry', retryAt })
            this.run(
              'UPDATE issues SET attempts=attempts+1,retry=? WHERE s=? AND topic=? AND upto=?',
              retryAt,
              s,
              topic,
              upto,
            )
            this.count('deferred')
            record(
              this,
              stage === 'write' ? 'retryStorage' : rejected ? 'retryEvidence' : 'retryModel',
              s,
              topic,
            )
          }
        } finally {
          this.cancel.delete(s)
        }
      }
    } finally {
      this.working = false
    }
  }
  add(row: Published) {
    const h = fp(row.method)
    if (this.get('SELECT 1 FROM banned WHERE hash=?', h)) return
    this.run(
      'INSERT INTO team VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,topic=excluded.topic,hash=excluded.hash,card=excluded.card,seen=excluded.seen WHERE excluded.revision>=team.revision',
      row.id,
      row.revision,
      row.method.problem,
      h,
      JSON.stringify(row.method),
      Date.now(),
    )
  }
  apply(batch: Batch, reset = false) {
    this.tx(() => {
      if (reset) {
        this.run('DELETE FROM team')
        this.run('DELETE FROM anchors')
      }
      for (const r of batch.changes) {
        if (r.kind === 'publish' && r.method) this.add({ id: r.id, revision: r.revision, method: r.method })
        else {
          this.run('DELETE FROM anchors WHERE id=? AND revision<=?', r.id, r.revision)
          this.run('DELETE FROM team WHERE id=? AND revision<=?', r.id, r.revision)
          for (const h of r.banned) {
            const until = r.retryAt?.[h]
            if (until !== undefined) {
              this.run('INSERT OR REPLACE INTO cooldowns VALUES(?,?,?)', this.library, h, until)
            }
            this.run(
              'DELETE FROM proof_queue WHERE hash=? AND s IN(SELECT s FROM ownership WHERE library=?)',
              h,
              this.library,
            )
            if (until === undefined || until > Date.now())
              this.run('INSERT OR IGNORE INTO banned VALUES(?)', h)
            // Discard the old proof, never schedule it for a timed replay. A
            // fresh offline verification after the deadline can survive a late feed.
            const cutoff = until ?? Number.MAX_SAFE_INTEGER
            for (const issue of this.rows(
              `SELECT i.s,i.topic FROM issues i JOIN ownership w ON i.s=w.s WHERE w.library=? AND i.hash=?
               AND NOT EXISTS(SELECT 1 FROM outbox o JOIN destination d USING(request) WHERE d.library=w.library AND o.s=i.s AND o.hash=i.hash AND o.kind='proposal' AND coalesce(json_extract(o.body,'$.verifiedAt'),o.created)>=? AND o.state IN('queued','published','merged','exists'))`,
              this.library,
              h,
              cutoff,
            ))
              this.forgetProof(issue.s, issue.topic)
            this.run(
              "UPDATE outbox SET state='banned',body=NULL WHERE ((hash=? AND coalesce(json_extract(body,'$.verifiedAt'),created)<?) OR target=? OR json_extract(body,'$.base.id')=?) AND request IN (SELECT request FROM destination WHERE library=(SELECT v FROM kv WHERE k='library'))",
              h,
              cutoff,
              r.id,
              r.id,
            )
          }
        }
      }
      this.trim()
      if (reset || this.value('cold') === '1') this.set('cold', batch.more ? '1' : '0')
      this.set('epoch', batch.epoch)
      this.set('through', String(batch.through))
    })
  }
  trim() {
    this.run('DELETE FROM team WHERE id IN (SELECT id FROM team ORDER BY seen DESC LIMIT -1 OFFSET 2048)')
  }
  candidates(topic: Problem): Published[] {
    return this.rows(
      'SELECT id,revision,card FROM team WHERE topic=? AND hash NOT IN(SELECT hash FROM issues JOIN ownership USING(s) WHERE library=? AND blocked=1 AND hash IS NOT NULL) ORDER BY seen DESC LIMIT 12',
      topic,
      this.library,
    ).map((r) => ({ id: r.id, revision: r.revision, method: JSON.parse(r.card) }))
  }
  panel(text = '', limit = 40, includeFacts = true) {
    const base = this.browse(text, limit, true, includeFacts)
    const query = text.trim().slice(0, 100)
    const grouped = `FROM issues i JOIN sessions s ON s.s=i.s JOIN ownership w ON w.s=s.s WHERE w.library=(SELECT v FROM kv WHERE k='library') AND i.done<i.upto AND s.private=0`
    const here = `o.request IN (SELECT request FROM destination WHERE library=(SELECT v FROM kv WHERE k='library'))`
    const queued = `FROM outbox o JOIN sessions s ON s.s=o.s WHERE ${here} AND o.kind='proposal' AND o.state='queued' AND s.private=0
      AND NOT EXISTS (SELECT 1 FROM team WHERE hash=o.hash) AND NOT EXISTS(SELECT 1 FROM banned WHERE hash=o.hash)`
    const posted = `FROM outbox o JOIN acknowledged a ON a.request=o.request WHERE ${here} AND o.kind='proposal'`
    const topic = (code: string) => problems[realTopic(code)] ?? '待核对'
    const matches = matchesQuery(query)
    const search = (rows: any[]) => rows.filter(matches).slice(0, limit)
    const activeIssues = search(
      this.rows(
        `SELECT i.s,group_concat(DISTINCT i.topic) topics,max(i.retry) retry,max(i.attempts) attempts ` +
          grouped +
          ' GROUP BY i.s ORDER BY min(i.rowid) LIMIT 2048',
      ).map((r) => ({
        text: r.topics.split(',').map(topic).join(' · '),
        code: sha(r.s).slice(0, 8),
        retry: r.retry,
        attempts: r.attempts,
      })),
    )
    const pending = [
      ...new Map([...activeIssues, ...this.study.pending().filter(matches)].map((r) => [r.code, r])).values(),
    ].slice(0, limit)
    const sending = search(
      this.rows(
        'SELECT o.topic,o.hash,o.body,min(o.created) created ' +
          queued +
          ' GROUP BY o.hash ORDER BY created LIMIT ' +
          (query ? 2048 : limit),
      ).map((r) => {
        const method = methodSchema.parse(JSON.parse(r.body).method)
        return {
          text: render(method),
          detail: describe(method),
          code: r.hash.slice(0, 8),
          created: r.created,
        }
      }),
    )
    const receipts = search(
      this.rows(
        'SELECT o.topic,o.s,o.hash,o.state,max(o.created) created ' +
          posted +
          ' GROUP BY o.hash ORDER BY created DESC LIMIT ' +
          (query ? 2048 : limit),
      ).map((r) => ({ ...r, text: topic(r.topic) })),
    )
    // Resolve only this page of receipts, from their original, still eligible session.
    const details = new Map(
      (receipts.length
        ? this.rows(
            `SELECT i.hash,i.card FROM json_each(?) page
        JOIN issues i ON i.hash=json_extract(page.value,'$.hash') AND i.s=json_extract(page.value,'$.s')
        JOIN sessions s ON s.s=i.s WHERE s.private=0 AND i.blocked=0 AND i.card IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM banned WHERE hash=i.hash)`,
            JSON.stringify(
              receipts
                .filter((r) => !['banned', 'stale', 'rejected'].includes(r.state))
                .map(({ s, hash }) => ({ s, hash })),
            ),
          )
        : []
      ).map((r) => [r.hash, describe(methodSchema.parse(JSON.parse(r.card)))] as const),
    )
    const sent = receipts.map(({ text, hash, state, created }) => ({
      text,
      code: hash.slice(0, 8),
      state,
      created,
      detail: details.get(hash),
    }))
    const scoped = this.claims.panel(matches, limit, !!query)
    const studied = this.study.panel(limit, matches, !!query)
    const leads = this.leads.panel(matches, limit, !!query)
    const { team: omitted, stats, ...own } = base
    const { team: cached, states, jobs, queued: allJobs, ...counters } = stats
    const count = (key: string, from: string) => this.get('SELECT count(distinct ' + key + ') n ' + from).n
    return {
      ...own,
      autoExtract: this.autoExtract,
      activity: recent(this),
      history: studied.history,
      lastTrial:
        this.get(
          "SELECT o.created,o.state FROM outbox o JOIN sessions s ON o.s=s.s JOIN destination d ON d.request=o.request WHERE o.kind='trial' AND d.library=? AND s.private=0 ORDER BY o.created DESC LIMIT 1",
          this.library,
        ) ?? null,
      pending,
      sending: [...leads.sending.entries, ...scoped.sending.entries, ...sending]
        .sort((a, b) => a.created - b.created)
        .slice(0, limit),
      sent: [...leads.sent.entries, ...scoped.sent.entries, ...sent]
        .sort((a, b) => b.created - a.created)
        .slice(0, limit),
      personal: Array.from(
        { length: Math.max(scoped.personal.entries.length, own.personal.length, studied.entries.length) },
        (_, i) => [scoped.personal.entries[i], own.personal[i], studied.entries[i]],
      )
        .flat()
        .filter(Boolean)
        .slice(0, limit),
      stats: {
        ...counters,
        personal: counters.personal + scoped.personal.total + studied.total,
        pending: this.get('SELECT count(*) n FROM (SELECT i.s ' + grouped + ' UNION ' + pendingStudy + ')').n,
        sending: count('o.hash', queued) + scoped.sending.total + leads.sending.total,
        sent: count('o.hash', posted) + scoped.sent.total + leads.sent.total,
      },
    }
  }
  browse(text = '', limit = 40, personalOnly = false, includeFacts = true) {
    const t = text.trim().slice(0, 100)
    const terms = factQuery(t)
    const matches = matchesQuery(t)
    const local = !includeFacts
      ? []
      : terms
        ? this.rows(
            'SELECT value,observed FROM facts WHERE rowid IN(SELECT rowid FROM fact_fts WHERE words MATCH ?) ORDER BY observed DESC LIMIT ?',
            terms,
            limit,
          )
        : this.rows('SELECT value,observed FROM facts ORDER BY observed DESC LIMIT ?', limit)
    const list = (table: 'team' | 'issues') =>
      this.rows(
        'SELECT * FROM ' +
          table +
          ' WHERE card IS NOT NULL ' +
          (table === 'issues'
            ? `AND blocked=0 AND hash NOT IN (SELECT hash FROM banned) AND s IN (SELECT x.s FROM sessions x JOIN ownership w USING(s) WHERE x.private=0 AND w.library=(SELECT v FROM kv WHERE k='library')) GROUP BY hash ORDER BY max(rowid) DESC`
            : "AND hash NOT IN(SELECT hash FROM issues JOIN ownership USING(s) WHERE library=(SELECT v FROM kv WHERE k='library') AND blocked=1 AND hash IS NOT NULL) ORDER BY seen DESC") +
          ' LIMIT ?',
        t ? 2048 : limit,
      )
        .map((r) => {
          const method = JSON.parse(r.card)
          return {
            id: r.id,
            revision: r.revision,
            text: render(method),
            topic: method.problem,
            ...(personalOnly ? { detail: describe(method), code: r.hash.slice(0, 8) } : {}),
          }
        })
        .filter(matches)
        .slice(0, limit)
    return {
      local,
      personal: list('issues'),
      team: personalOnly ? [] : list('team'),
      trial: trialState(this),
      private: this.value('private') === '1',
      stats: {
        team: this.get('select count(*) n from team').n,
        personal: this.get(
          `SELECT count(DISTINCT i.hash) n FROM issues i JOIN sessions x USING(s) JOIN ownership w USING(s) WHERE i.card IS NOT NULL AND i.blocked=0 AND x.private=0 AND w.library=(SELECT v FROM kv WHERE k='library') AND i.hash NOT IN (SELECT hash FROM banned)`,
        ).n,
        facts: this.get('select count(*) n from facts').n,
        jobs: this.get('select count(*) n from issues where done<upto').n,
        queued: this.get("select count(*) n from outbox where state='queued'").n,
        states: this.rows('SELECT state,count(*) n FROM outbox GROUP BY state'),
        counts: Object.fromEntries(this.rows('select * from counts').map((r) => [r.k, r.n])),
        lastSync: this.value('lastSync'),
      },
    }
  }
  close() {
    this.cancelExtraction()
    this.db.close()
  }
}
