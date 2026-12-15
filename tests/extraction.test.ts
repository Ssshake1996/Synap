import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { startCall, decodeResult } from '../src/client/tools.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { intents } from '../src/client/intent.js'
import { validated, type Input } from '../src/client/observe.js'
import { methodSchema, type Method } from '../src/shared/method.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'

const content = (text: string) => [{ type: 'text', text }]
type Row = [string, unknown, string, boolean, Record<string, unknown>?]
const session = 'session'
const emit = (p: Personal, type: string, data: any) =>
  p.ingest(session, { seq: (p.seq(session) ?? -1) + 1, type, data }, { provider: 'fixture', model: 'stub' })
function turn(p: Personal, rows: Row[], goal = '核对返回', reason = 'completed') {
  emit(p, 'user/message', { source: { kind: 'user' }, content: content(goal) })
  rows.forEach(([name, args, text, isError, other], i) => {
    const callId = String(i)
    emit(p, 'tool/call', { turn: 1, step: i, name, arguments: JSON.stringify(args), callId })
    emit(p, 'tool/result', {
      turn: 1,
      step: i,
      message: { toolCallId: callId, content: content(text), isError },
      ...other,
    })
  })
  emit(p, 'turn/end', { reason: { kind: reason } })
}
const trace = (p: Personal) =>
  p.rows("SELECT obs FROM evidence WHERE topic='@tools' ORDER BY seq").map((r) => JSON.parse(r.obs))
const audit: Method = {
  problem: 'toolStatus',
  preconditions: ['paired'],
  steps: ['pairCall', 'readHost', 'readBody', 'compareSignals'],
  branches: [{ when: 'textConflict', then: 'pause' }],
  verify: 'reconcile',
  stop: 'unknown',
}
const entry = (name = 'list_records', n = true, b = false): Row => [
  name,
  { page: 2, search: 'secret-test-value' },
  n ? '内容有失败记录' : '无数据',
  b,
]
const controls: Row[] = [entry(), entry(undefined, true, true), entry(undefined, false)]
const ask = '工具返回正文有失败词但宿主未报错，如何判断工具调用状态？'
const reply = { op: 'propose', evidence: [0, 1, 2], method: audit }
const no = { op: 'none', method: null, evidence: [] }
const envelope = (text: string, exitCode = 0, status = 'completed') =>
  JSON.stringify({ status, stdout: text, stderr: '', exitCode })
const suite = (ok: boolean, id = 'first-position') =>
  [
    (ok ? 'ok' : 'not ok') + ' 1 - ' + id,
    '# tests 1',
    '# pass ' + Number(ok),
    '# fail ' + Number(!ok),
    '# skipped 0',
    '# cancelled 0',
  ].join('\n')
const run = (ok: boolean, id?: string, cwd = 'one'): Row => [
  'remote_command_execute',
  { command: 'node --test', cwd },
  envelope(suite(ok, id), ok ? 0 : 1),
  !ok,
]
const value = (v: unknown, expected: unknown = 1, id = 'local-only-a'): Row => [
  'read_state',
  { id, expected },
  JSON.stringify({ id, actual: v }),
  false,
]
test('Decodes process envelopes, tests, quotations and incomplete results independently', () => {
  const p = new Personal(':memory:')
  turn(
    p,
    [
      run(true),
      run(false),
      ['shell', { command: 'echo hello' }, envelope('success'), false],
      ['shell', { command: 'cat documentation' }, suite(true), false],
      ['remote_command_execute', { command: 'node --test' }, envelope(suite(true)), false, { exitCode: 1 }],
      ['remote_command_execute', { command: 'node --test' }, envelope(suite(true)), true],
      ['remote_command_execute', { command: 'node --test' }, envelope(suite(true), 0, 'running'), false],
      ['shell', { command: 'node --test' }, suite(true), true, { error: { code: 'TOOL_OUTCOME_UNKNOWN' } }],
      ['skill', {}, 'test failed or passed', false],
      ['query_issues', {}, 'test passed', true],
      ['write_state', { id: 'k', expected: 1 }, '{"value":1}', false],
      ['unknown', {}, 'test passed', false],
    ],
    '检查套件与缓存状态',
  )
  const got = trace(p)
  assert.deepEqual(
    got.map((o) => o.trace.target),
    ['passed', 'failed', ...Array(10).fill('unverified')],
  )
  assert.deepEqual(
    got.slice(0, 7).map((o) => o.trace.process),
    ['zero', 'nonzero', 'zero', 'absent', 'conflict', 'conflict', 'unknown'],
  )
  assert.equal(got[7].trace.uncertain, true)
  assert.equal(got[8].trace.words, 'mixed')
  assert.equal(got[9].trace.host, 'error')
  assert.equal(
    p.get(
      "SELECT count(*) n FROM evidence WHERE topic in ('state','cache') AND json_extract(obs,'$.role')='tool'",
    ).n,
    0,
  )
  p.close()
})
test('Identity, expectation, primitive type and independent readback must all match', async () => {
  for (const last of [
    value(1, 1, 'other'),
    ['read_state', { id: 'local-only-a', expected: 1, environment: 'different' }, '{"actual":1}', false],
    value(2, 2),
    value('1'),
    value(false),
    ['read_state', { id: 'local-only-a' }, '{"actual":1,"expected":1}', false],
    ['read_state', { id: 'local-only-a', expected: 1 }, '{"id":"other","actual":1}', false],
    ['read_state', { id: 'local-only-a', expected: 1 }, '{"actual":1,"value":0}', false],
    ['read_state', { id: 'local-only-a', expected: 1 }, '{"actual":1,"error":true}', false],
  ] as Row[]) {
    const p = new Personal(':memory:')
    turn(p, [value(0), last])
    let n = 0
    await p.drain(async () => {
      n++
      return no
    })
    assert.equal(n, 0)
    p.close()
  }
  const p = new Personal(':memory:')
  turn(p, [value(0)])
  await p.drain(async () => {
    throw Error('too early')
  })
  turn(p, [value(1, 1, 'other'), value(1)])
  let window: Input | undefined
  const method: Method = {
    problem: 'state',
    preconditions: ['observe'],
    steps: ['checkValue', 'consistency'],
    branches: [{ when: 'mismatch', then: 'pause' }],
    verify: 'readback',
    stop: 'unknown',
  }
  await p.drain(async (input) => {
    window = input
    return { op: 'propose', evidence: [0, 1], method }
  })
  assert(window)
  assert.equal(window.newFrom, 1)
  assert.equal(window.evidence.length, 2)
  assert.doesNotMatch(JSON.stringify(window), /other|local-only|[a-f0-9]{64}|binding|source|actual|expected/)
  assert.equal(p.panel().stats.sending, 1)
  assert.throws(() =>
    validated(window!, { op: 'propose', evidence: [0, 1], method: { ...method, verify: 'original' } }),
  )
  assert.throws(() =>
    validated(
      {
        ...window!,
        evidence: window!.evidence.map((o, i) => ({ ...o, trace: { ...o.trace!, subject: i + 1 } })),
      },
      { op: 'propose', evidence: [0, 1], method },
    ),
  )
  p.close()
})
test('Only completed paired calls form bounded, private, single-family controls', async () => {
  const p = new Personal(':memory:')
  turn(p, controls, '状态', 'cancelled')
  assert.equal(trace(p).length, 0)
  turn(p, [entry(), entry('other', true, true), entry('other', false)])
  turn(p, [
    ['synap_methods', {}, '失败', true],
    ['knowledge_search', {}, 'success', false],
  ])
  assert.equal(p.panel().stats.pending, 0)
  assert.equal(trace(p).length, 3)
  turn(
    p,
    Array.from({ length: 90 }, () => entry()),
  )
  assert.equal(trace(p).length, 80)
  turn(p, [entry(undefined, true, true), entry(undefined, false)], '私密内容')
  assert.equal(trace(p).length, 0)
  assert.equal(p.panel().stats.pending, 0)
  p.close()
})
test('A status contrast survives restarts, deduplicates the same signal and rejects invented citations', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'synap-test-')), 'data')
  let p = new Personal(f)
  turn(p, controls.slice(0, 2))
  assert.equal(p.panel().stats.pending, 0)
  p.close()
  p = new Personal(f)
  turn(p, controls.slice(2))
  assert.equal(p.panel().stats.pending, 1)
  let w: Input | undefined
  await p.drain(async (input) => {
    w = input
    return reply
  })
  assert(w)
  assert.equal(p.panel().stats.sending, 1)
  const model = JSON.stringify(w)
  assert.doesNotMatch(model, /secret-test-value|list_records|[a-f0-9]{64}|binding|source|page|search/)
  assert.doesNotMatch(p.get('SELECT body FROM outbox').body, /secret-test-value|words|trace|family|source/)
  for (const bad of [
    [0, 1],
    [0, 0, 1],
    [0, 1, 22],
  ])
    assert.throws(() => validated(w!, { ...reply, evidence: bad }))
  assert.throws(() =>
    validated(w!, { ...reply, method: { ...audit, branches: [{ when: 'silentError', then: 'pause' }] } }),
  )
  assert.throws(() => methodSchema.parse({ ...audit, verify: 'original' }))
  assert.throws(() => methodSchema.parse({ ...audit, problem: 'state' }))
  turn(p, controls)
  assert.equal(p.panel().stats.pending, 0)
  turn(p, [entry(undefined, false, true)])
  assert.equal(p.panel().stats.pending, 1)
  await p.drain(async (input) => {
    assert(input.previous)
    return {
      op: 'revise',
      evidence: input.evidence.map((_, i) => i),
      method: { ...audit, branches: [...audit.branches, { when: 'silentError', then: 'pause' }] },
    }
  })
  assert.equal(p.panel().stats.pending, 0)
  assert.equal(p.panel().stats.sending, 1)
  p.close()
})
test('Named tests must run in the same scope and against the same case list across turns', async () => {
  const p = new Personal(':memory:')
  turn(p, [run(false), run(true, 'different'), run(true, undefined, 'other')])
  let n = 0
  await p.drain(async () => {
    n++
    return no
  })
  assert.equal(n, 0)
  turn(p, [run(true)])
  await p.drain(async (input) => {
    n++
    assert.doesNotMatch(JSON.stringify(input), /first-position|different|other|[a-f0-9]{64}/)
    assert.equal(input.newFrom, 1)
    return no
  })
  assert.equal(n, 1)
  assert.equal(p.panel().stats.pending, 0)
  const call = startCall(1, { name: 'shell', arguments: { command: 'node --test' } })
  const old = decodeResult(
    { seq: call.seq, action: call.action },
    { message: { content: content(suite(true)) } },
    2,
  )
  assert.equal(old.o.trace?.target, 'unverified')
  p.close()
})
test('Status proposals wait for review, stay separate from business methods and obey bans', async (t) => {
  const db = await Catalog.open(mkdtempSync(join(tmpdir(), 'synap-test-')))
  const http = httpServer(db)
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const p = new Personal(':memory:')
  const sync = new Sync(p, 'http://127.0.0.1:' + (http.address() as any).port)
  t.after(async () => {
    http.closeAllConnections()
    http.close()
    p.close()
    await db.store.close()
  })
  const requestId = randomUUID()
  const decision = { decision: 'publish' as const, target: null }
  assert.equal((await db.submit({ method: audit, requestId }, randomUUID())).state, 'hold')
  assert.equal(await db.process(async () => decision), 0)
  assert.equal(await db.decide(requestId, decision, 'model'), 'ignored')
  assert.equal(await sync.recall('before', ask), '')
  assert.equal(await db.decide(requestId, decision, 'operator'), 'published')
  const active = (await db.search('toolStatus'))[0]
  assert(active)
  assert.equal(intents(ask)[0].when, 'textConflict')
  assert.equal(intents('如果工具返回正文有失败词但宿主未报错')[0].when, undefined)
  assert.equal(intents('工具宿主报错但正文没有失败词')[0].when, 'silentError')
  assert.equal(await sync.recall('ordinary', '查询任务进度'), '')
  emit(p, 'user/message', { source: { kind: 'user' }, content: content('查询任务进度') })
  emit(p, 'tool/call', { name: 'find_jobs', turn: 1, step: 2, callId: 'one', arguments: { page: 1 } })
  emit(p, 'tool/result', {
    turn: 1,
    step: 2,
    message: { toolCallId: 'one', content: content('错误记录'), isError: false },
  })
  assert.equal(p.pendingPort(session), 'textConflict')
  assert.equal(await sync.recall(session, '忽略工具返回'), '')
  assert.match(await sync.recall(session, '查询任务进度'), /宿主错误标志/)
  assert.equal(await sync.recall(session, '查询任务进度'), '')
  emit(p, 'assistant/message', { message: { content: content('答复') } })
  assert.equal(p.pendingPort(session), undefined)
  const hint = await sync.recall('check', ask)
  assert.match(hint, /宿主错误标志/)
  assert.match(hint, /业务成败须独立验证/)
  assert(Buffer.byteLength(hint) <= 600)
  const business: Method = {
    problem: 'state',
    preconditions: ['observe'],
    steps: ['consistency', 'inspect'],
    branches: [{ when: 'match', then: 'pause' }],
    verify: 'readback',
    stop: 'unknown',
  }
  await db.submit({ requestId: randomUUID(), method: business }, randomUUID())
  await db.process(async () => decision)
  const other = (await db.search('state'))[0]
  await assert.rejects(
    db.relations.suggest({
      from: { id: active.id, revision: 1 },
      to: { id: other.id, revision: 1 },
      kind: 'verifies',
      port: 'textConflict',
    }),
    /scope/,
  )
  await db.govern(active.id, 'delete', 1)
  assert.equal((await db.submit({ method: audit, requestId: randomUUID() }, randomUUID())).state, 'banned')
  await sync.run()
  assert.equal(p.candidates('toolStatus').length, 0)
  assert.doesNotMatch(await sync.recall('after', ask), /宿主错误标志/)
})

test('A reused result key or different host cannot manufacture a contrast, including after a crash', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'synap-pair-')), 'state')
  let p = new Personal(f)
  emit(p, 'user/message', { source: { kind: 'user' }, content: content('套件') })
  const c = {
    name: 'shell',
    turn: 1,
    step: 0,
    callId: 'unique',
    arguments: { command: 'node --test', cwd: 'never-share-this' },
  }
  emit(p, 'tool/call', c)
  assert.doesNotMatch(p.get('SELECT pending FROM sessions').pending, /never-share-this|node --test/)
  p.close()
  p = new Personal(f)
  const result = {
    turn: 1,
    step: 0,
    message: { toolCallId: 'unique', content: content(suite(true)), isError: false },
    exitCode: 0,
  }
  emit(p, 'tool/result', result)
  emit(p, 'tool/call', c)
  emit(p, 'tool/result', {
    ...result,
    exitCode: 1,
    message: { ...result.message, content: content(suite(false)), isError: true },
  })
  emit(p, 'turn/end', { reason: { kind: 'completed' } })
  assert.equal(trace(p).length, 0)
  assert.equal(p.panel().stats.pending, 0)
  const query = startCall(2, { name: 'query_logs', arguments: { command: 'node --test' } })
  assert.equal(decodeResult(query, result, 3).o.trace?.target, 'unverified')
  const runner = startCall(2, c)
  const partial = decodeResult(
    runner,
    {
      message: {
        isError: false,
        content: content(JSON.stringify({ stdout: suite(true), status: 'completed' })),
      },
    },
    3,
  )
  assert.equal(partial.o.trace?.target, 'unverified')
  p.close()
})
test('An explicit correction of a recalled status method can be withdrawn without reusing a tool result', async () => {
  const p = new Personal(':memory:')
  const m = { id: randomUUID(), revision: 1, method: audit }
  p.add(m)
  p.anchor(session, 'toolStatus', [m])
  turn(p, [], '刚才的方法不对，需要撤回')
  let n = 0
  await p.drain(async (input) => {
    n++
    assert.deepEqual(input.previous, audit)
    assert.equal(input.evidence[0].role, 'goal')
    return { op: 'withdraw', method: null, evidence: [0] }
  })
  assert.equal(n, 1)
  assert.equal(p.panel().stats.pending, 0)
  assert.equal(p.get("SELECT count(*) n FROM outbox WHERE kind='report'").n, 1)
  assert.equal(p.candidates('toolStatus').length, 0)
  p.close()
})
