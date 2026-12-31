import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { testDir } from './temp.js'
import { events } from '../evals/implicit-inputs.js'
import { events as turns, fixtures, offline } from '../examples/replay.js'
import { Personal } from '../src/client/local.js'
import { ExtractionLog } from '../src/client/extraction-log.js'
import { HistoryReader } from '../src/dsh/history.js'
import { classifyTurn, hostModel } from '../src/dsh/host.js'

const secret = 'syntheticHost-404'
const unsafe = 'https://' + secret + '/raw?api_key=secret123'
const route = { provider: secret, model: secret }
const session = { id: secret, version: 4 }
const sample = events('更新后用 SHOW work_mem 读回原会话参数，再用新会话比较实际值。')
const logPath = (dir: string) => join(dir, 'logs', 'extraction.jsonl')
const read = (dir: string) =>
  readFileSync(logPath(dir), 'utf8')
    .trim()
    .split('\n')
    .map((x) => JSON.parse(x))
function device(t: test.TestContext) {
  const dir = testDir(),
    printed: string[] = []
  const log = new ExtractionLog(dir, (line) => printed.push(line))
  const l = new Personal(':memory:', log)
  t.after(() => l.close())
  return { l, dir, printed }
}
function model(text: string, finish: object = { kind: 'stop' }) {
  return {
    prepareCall: async () => ({
      config: {},
      stream: async function* () {
        yield { type: 'block-end', block: { type: 'text', text } }
        yield { type: 'finish', reason: finish }
      },
    }),
  }
}
function feed(l: Personal) {
  for (const e of turns(fixtures[0]))
    l.ingest(session.id, { ...e, seq: (l.seq(session.id) ?? -1) + 1 }, route)
}
test('idle failures retain UI code, stage and actual retry deadline without raw provider data', async (t) => {
  const { l, dir, printed } = device(t)
  const cases = [
    ['route', 'route_missing', new Error('No active model route')],
    ['model', 'network', new Error(unsafe, { cause: { code: 'ECONNRESET' } })],
    ['model', 'timeout', new DOMException(unsafe, 'TimeoutError')],
    [
      'model',
      'http',
      Object.assign(new Error(unsafe), {
        failure: { status: 401, code: 'INVALID_CREDENTIAL', message: unsafe },
      }),
    ],
    [
      'model',
      'http',
      model('', { kind: 'error', failure: { status: 429, code: 'RATE_LIMIT', message: unsafe } }),
    ],
    ['model', 'max_tokens', model('{"incomplete":', { kind: 'max-tokens' })],
    ['parse', 'invalid_json', model(unsafe)],
    ['validate', 'invalid_schema', model(JSON.stringify({ kind: unsafe }))],
  ] as const
  for (const [i, [stage, code, fault]] of cases.entries()) {
    const h = new HistoryReader(
      l,
      { readSession: async () => ({ session, events: sample }) },
      async (d, s) => {
        if ('prepareCall' in fault) return classifyTurn(fault, route, d, s)
        throw fault
      },
    )
    h.wake(session.id)
    await h.tick(() => true)
    const row = l.study.progress(session.id)
    const event = read(dir).at(-1)
    assert.equal(row.state, 'retry')
    assert.equal(event.session, l.panel().history.rows[0].code)
    assert.equal(event.stage, stage)
    assert.equal(event.code, code)
    assert.equal(event.action, 'retry')
    assert.equal(event.attempt, i + 1)
    assert.equal(event.source, 'history')
    assert.equal(event.seq, 2)
    assert.ok(Number.isFinite(Date.parse(event.time)) && event.durationMs >= 0)
    assert.equal(Date.parse(event.retryAt), row.retry)
    assert.equal(read(dir).length, i + 1)
    assert.ok(printed[i].endsWith(JSON.stringify(event)))
    l.run('UPDATE learning_progress SET retry=0')
  }
  assert.equal(read(dir)[3].httpStatus, 401)
  assert.equal(read(dir)[4].httpStatus, 429)
  assert.equal(read(dir)[1].detail, 'ECONNRESET')
  const data = readFileSync(logPath(dir), 'utf8') + printed.join('')
  for (const value of [secret, 'api_key', 'secret123', 'work_mem', 'https://', '更新后', 'incomplete'])
    assert(!data.includes(value))
})
test('live malformed output, evidence quarantine and storage errors have different outcomes', async (t) => {
  const { l, dir } = device(t)
  feed(l)
  await l.drain(hostModel(model(unsafe)))
  assert.equal(read(dir)[0].stage, 'parse')
  l.run('UPDATE issues SET retry=0')
  await l.drain(async () => ({ op: 'none', evidence: [900], method: null }))
  const second = read(dir)[1]
  assert.equal(second.stage, 'validate')
  assert.equal(second.action, 'quarantine')
  assert.equal(second.retryAt, undefined)
  assert.equal(l.panel().stats.counts.invalidOutput, 1)
  const b = device(t)
  feed(b.l)
  b.l.db.exec(
    "CREATE TRIGGER full_disk BEFORE INSERT ON outbox BEGIN SELECT RAISE(ABORT,'syntheticHost-404'); END",
  )
  for (let i = 0; i < 2; i++) {
    b.l.run('UPDATE issues SET retry=0')
    await b.l.drain(offline)
    const record = read(b.dir).at(-1)
    assert.equal(record.source, 'live')
    assert.equal(record.stage, 'write')
    assert.equal(record.code, 'storage')
    assert.equal(record.action, 'retry')
    assert.equal(Date.parse(record.retryAt), b.l.get('SELECT retry FROM issues WHERE upto>done').retry)
  }
  b.l.db.exec('DROP TRIGGER full_disk; UPDATE issues SET retry=0')
  await b.l.drain(offline)
  assert.equal(b.l.panel().stats.sending, 1)
  assert.equal(read(b.dir).length, 2)
  assert.ok(!readFileSync(logPath(b.dir), 'utf8').includes(secret))
})
test('session listing, source read, intentional pause and private sources', async (t) => {
  const { l, dir, printed } = device(t)
  const fail = async () => {
    throw Error(unsafe)
  }
  const h = new HistoryReader(l, { listSessions: fail, readSession: fail }, fail)
  await h.tick(() => true)
  assert.equal(read(dir)[0].stage, 'list')
  assert.equal(read(dir)[0].session, undefined)
  l.study.register(session.id, 0)
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(read(dir)[1].stage, 'read')
  assert.equal(Date.parse(read(dir)[1].retryAt), l.study.progress(session.id).retry)
  const c = new HistoryReader(l, { readSession: async () => ({ session, events: sample }) }, async () => {
    c.cancel()
    throw Error(unsafe)
  })
  l.run('UPDATE learning_progress SET retry=0')
  c.wake(session.id)
  await c.tick(() => true)
  l.protect(session.id)
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(printed.length, 2)
  assert.equal(read(dir).length, 2)
})
test('rotation keeps three bounded JSONL files, console and file failures are isolated', async (t) => {
  const root = testDir()
  const log = new ExtractionLog(
    root,
    () => {
      throw Error(unsafe)
    },
    480,
  )
  for (let i = 0; i < 35; i++)
    log.write({
      source: 'history',
      stage: 'read',
      action: 'next_scan',
      started: Date.now(),
      seq: i,
      error: Error(unsafe),
    })
  const files = readdirSync(join(root, 'logs'))
  assert.equal(files.length, 3)
  for (const f of files) {
    const data = readFileSync(join(root, 'logs', f), 'utf8')
    assert(Buffer.byteLength(data) <= 480 && !data.includes(secret))
    for (const line of data.trim().split('\n')) assert.equal(JSON.parse(line).stage, 'read')
  }
  assert.equal(read(root).at(-1).seq, 34)
  const printed: string[] = []
  const broken = testDir()
  writeFileSync(join(broken, 'logs'), 'blocked')
  const other = new Personal(':memory:', new ExtractionLog(broken, (line) => printed.push(line)))
  t.after(() => other.close())
  feed(other)
  await other.drain(async () => {
    throw Error(unsafe)
  })
  assert.equal(other.get('SELECT attempts FROM issues WHERE upto>done').attempts, 1)
  assert(printed.some((x) => x.includes('model_failed')))
  assert(!printed.join('').includes(secret))
  other.run('UPDATE issues SET retry=0')
  await other.drain(offline)
  assert.equal(other.panel().stats.sending, 1)
})

test('a failed second read or local commit leaves the same turn available to retry', async (t) => {
  const { l, dir } = device(t)
  let reads = 0
  const input = events('更新后用 `SHOW work_mem` 读回原会话参数，再用新会话比较实际值。')
  const h = new HistoryReader(
    l,
    {
      readSession: async () => {
        if (++reads === 2) throw Object.assign(Error(unsafe), { code: 'ENOENT' })
        return { session, events: input }
      },
    },
    async () => ({
      kind: 'hypothesis',
      summary: '',
      evidence: [],
      concepts: ['K1'],
      checks: [
        {
          condition: '更新后',
          operation: '读取原会话参数',
          verify: '用新会话比较实际值',
          refs: ['K1'],
          use: -1,
        },
      ],
    }),
  )
  const resume = async () => {
    l.run('UPDATE learning_progress SET retry=0')
    h.wake(session.id)
    await h.tick(() => true)
  }
  await resume()
  assert.equal(read(dir)[0].stage, 'recheck')
  assert.equal(read(dir)[0].detail, 'ENOENT')
  assert.equal(l.study.progress(session.id).reason, 'read')
  l.db.exec(
    "CREATE TRIGGER blocked BEFORE INSERT ON learning_receipts BEGIN SELECT RAISE(ABORT,'syntheticHost-404'); END",
  )
  await resume()
  assert.equal(read(dir)[1].stage, 'write')
  assert.equal(l.study.progress(session.id).reason, 'storage')
  assert.equal(l.study.progress(session.id).cursor, -1)
  l.db.exec('DROP TRIGGER blocked')
  await resume()
  assert.equal(l.study.progress(session.id).state, 'done')
  assert.equal(l.get('SELECT count(*) n FROM learning_receipts').n, 1)
  assert.equal(read(dir).length, 2)
  assert.equal(l.panel().history.rows[0].code, read(dir)[0].session)
})
test('an invalid first pass and a failed manual replay have different retry policies', async (t) => {
  const { l, dir } = device(t)
  const input = events('将 LUN 的 lun1 映射给 host1，核对两端映射。')
  const use = {
    role: '资源',
    action: '映射给',
    peer: '访问组',
    need: 'identity',
    offers: 'relation',
    check: '核对两端',
    guard: '需要独立核对',
    negative: false,
    mentions: ['T1', 'T2'],
    pairs: [['T1', 'T2']],
    tool: -1,
  }
  let calls = 0
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () => {
    const proposal = { kind: 'hypothesis', summary: '', evidence: [], uses: [use] }
    if (++calls === 1) return { ...proposal, extra: unsafe }
    if (calls === 2) return proposal
    throw Object.assign(Error(unsafe), { statusCode: 503 })
  })
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(calls, 2)
  assert.equal(read(dir)[0].action, 'repair')
  assert.equal(l.study.progress(session.id).state, 'done')
  const pending = l.leads.pending()
  assert.equal(pending.length, 1)
  l.run('DELETE FROM study_metrics')
  h.queueReplay((await h.previewReplay()).ticket!)
  await h.tick(() => true)
  const last = read(dir)[1]
  assert.equal(last.source, 'replay')
  assert.equal(last.action, 'manual')
  assert.equal(last.httpStatus, 503)
  assert.equal(l.get('SELECT state FROM study_replay').state, 'failed')
  assert.deepEqual(l.leads.pending(), pending)
  assert.ok(!readFileSync(logPath(dir), 'utf8').includes(secret))
})
