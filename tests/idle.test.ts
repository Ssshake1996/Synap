import test from 'node:test'
import { testDir } from './temp.js'
import { attach } from '../src/dsh/host.js'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Personal } from '../src/client/local.js'
import { HistoryReader } from '../src/dsh/history.js'
import { digest, decide, type Digest } from '../src/client/digest.js'
import type { Event } from '../src/client/observe.js'

const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const content = (text: string) => [{ type: 'text', text }]
function turn(
  offset = 0,
  name = 'test',
  result = 'test passed',
  text = '合成项目示例号的合并检查必须保留一次回执，请验证测试结果',
) {
  const events: Event[] = []
  const add = (type: string, data: any) =>
    events.push({ type, data, seq: offset + events.length, time: Date.now() })
  const key = { turn: 1, step: 0 }
  add('turn/start', {})
  add('user/message', { source: { kind: 'user' }, content: content(text) })
  add('tool/call', {
    ...key,
    callId: 'synthetic',
    name,
    arguments: name === 'test' ? '单跑测试 fixture' : { command: 'echo synthetic' },
  })
  add('tool/result', {
    ...key,
    message: { toolCallId: 'synthetic', isError: false, content: content(result) },
  })
  add('assistant/message', { message: { content: content('执行检查已通过，还要独立验证。') } })
  add('turn/end', { reason: { kind: 'completed' } })
  return events
}
const verified = { kind: 'verified', summary: '单跑测试通过', evidence: [0] }
const none = { kind: 'insufficient', summary: '', evidence: [] }
const rule = { kind: 'declaration', summary: '合并检查需保留一次回执', evidence: [] }
function setup(events = turn(), answer: (d: Digest) => Promise<unknown> = async () => verified) {
  const l = new Personal(':memory:'),
    session = { id: 'synthetic', version: 4 }
  let calls = 0
  const inputs: Digest[] = []
  const api = {
    listSessions: async () => [{ header: session }],
    readSession: async () => ({ session, events, inheritedEventCount: 0 }),
  }
  const h = new HistoryReader(l, api, async (d) => {
    calls++
    inputs.push(d)
    return answer(d)
  })
  const tick = () => h.tick(() => true)
  return { l, h, tick, api, inputs, calls: () => calls, session, events }
}
test('idle-test: paired target, no prior topic required. Exit zero, unrelated speech and duplicate receipts are not target proof', () => {
  const d = digest(turn())
  const trace = d.tools[0]
  assert.deepEqual([decide(d, verified).kind, trace.operation, trace.target], labels['idle-test'])
  const shell = turn(0, 'bash', '{"exitCode":0,"stdout":"synthetic-test passed"}')
  assert.notEqual(decide(digest(shell), verified).kind, 'verified')
  const paired = turn()
  paired.splice(4, 0, paired[3])
  assert.equal(digest(paired).tools.length, 0)
  const hidden = turn(
    0,
    'bash',
    'secret fixture',
    '测试 F:\\example\\synthetic.exe user@example.com --code synthetic 54321 合成项目示例号',
  )
  const safe = JSON.stringify(digest(hidden))
  assert.doesNotMatch(safe, /synthetic|example|54321|secret|合成项目示例号|--code/i)
  assert.throws(() => decide(d, { ...verified, evidence: [3] }))
})
test('idle-declaration: user goal without tools, protected material cannot be promoted', async () => {
  const events = turn()
    .filter((e) => !e.type.startsWith('tool/'))
    .map((e, seq) => ({ ...e, seq }))
  const x = setup(events, async () => rule)
  await x.tick()
  const row = x.l.panel().personal[0]
  assert.equal('grade' in row && row.grade, labels['idle-declaration'][0])
  assert.equal(x.l.panel('回执').stats.sending, 1)
  x.l.protect(x.session.id)
  assert.equal(x.l.panel().stats.personal, 0)
  x.l.close()
})
test('idle scan resumes at a distinct cursor, keeps one turn of context and queues a safe historical candidate once', async () => {
  const x = setup(turn(), async () => rule)
  x.l.register(x.session.id, x.events.length)
  await x.tick()
  assert.equal(x.calls(), 1)
  assert.equal(x.l.panel().stats.personal, 1)
  assert.equal(x.l.panel().stats.sending, 1)
  const other = new HistoryReader(x.l, x.api, async () => {
    throw Error('repeat')
  })
  await other.tick(() => true)
  assert.equal(x.l.panel().history.rows[0].state, 'done')
  x.events.push(...turn(x.events.length))
  x.h.wake(x.session.id)
  await x.tick()
  assert.equal(x.calls(), 2)
  assert.ok(x.inputs[1].previous)
  assert.equal(x.l.panel().stats.personal, 1)
  assert.equal(x.l.seq(x.session.id), 5)
  x.l.close()
})
test('idle scan ignores branches, protected history, incomplete turns, paused intervals and replacement history', async () => {
  for (const mode of [
    'branch',
    'veto',
    'unfinished',
    'paused',
    'replaced',
    'private',
    'redacted',
    'different library',
  ]) {
    const x = setup()
    if (mode === 'branch') Object.assign(x.session, { parentSession: 'missing' })
    if (mode === 'veto') x.events[1].data.content = content('不要记录，仅本地')
    if (mode === 'unfinished') x.events.pop()
    if (mode === 'paused')
      x.l.run('INSERT INTO extraction_pauses(started,ended) VALUES(0,?)', Date.now() + 1000)
    if (mode === 'replaced') x.events[1].surfaceOp = { op: 'replace' }
    if (mode === 'private') x.l.protect(x.session.id)
    if (mode === 'redacted') x.events[4].data.message.private = true
    if (mode === 'different library') {
      x.l.bind('old')
      x.l.register(x.session.id)
      x.l.bind('new', { url: 'http://127.0.0.1:9', transfer: false })
    }
    await x.tick()
    assert.equal(x.calls(), 0, mode)
    x.l.close()
  }
})
test('idle holds a failed reply for retry, cancels stale work, records abstention and caps budget', async () => {
  const x = setup(turn(), async () => null)
  await x.tick()
  assert.equal(x.l.panel().stats.pending, 1)
  await x.tick()
  assert.equal(x.calls(), 1)
  x.l.close()
  const y = setup(turn(), async () => {
    y.l.setAutoExtract(false)
    y.l.setAutoExtract(true)
    return verified
  })
  await y.tick()
  assert.equal(y.l.panel().stats.personal, 0)
  y.l.close()
  const z = setup(turn(), async () => none)
  await z.tick()
  assert.equal(z.l.panel().history.rows[0].reason, 'insufficient')
  assert.equal(z.l.panel().stats.pending, 0)
  while (z.l.study.reserve()) {}
  assert.equal(z.l.study.available(), false)
  assert.equal(z.l.panel().history.remaining, 0)
  z.l.close()
})

test('idle projection retains mixed-language clauses on both sides of a command and distinguishes uncertain evidence', () => {
  const a = digest(
    turn(
      0,
      'bash',
      '{"exitCode":0}',
      '服务请求超时，可能是缓存过期。执行 powershell --secret hidden 后台命令，检查状态。',
    ),
  )
  for (const term of ['超时', '缓存', '过期', '检查', '状态']) assert.ok(a.goal.includes(term))
  assert.doesNotMatch(JSON.stringify(a), /powershell|hidden|secret/)
  assert.equal(
    decide(a, { kind: 'hypothesis', summary: '缓存过期可能导致超时', evidence: [] }).kind,
    labels['idle-hypothesis'][0],
  )
  assert.equal(
    decide(a, { kind: 'method', summary: '发生超时时检查缓存过期状态', evidence: [] }).kind,
    labels['idle-method'][0],
  )
})
test('already handled turns and suspended context never create a second call. Recent reasons survive a restart', async () => {
  const x = setup([...turn(), ...turn(6), ...turn(12)])
  x.l.register(x.session.id)
  x.l.study.handled(x.session.id, 5)
  x.l.study.handled(x.session.id, 11, 'paused')
  for (let i = 0; i < 3; ++i) await x.tick()
  assert.equal(x.calls(), 1)
  assert.equal(x.inputs[0].previous, undefined)
  assert.deepEqual(x.l.panel().history.rows[0].recent, ['test_passed', 'paused', 'handled'])
  x.l.close()
})
test('DSH cold start uses current model, works offline and reopens without double charging or exposing session identifiers', async () => {
  const dir = testDir()
  const session = { id: 'opaque-synthetic-session', version: 4 },
    events = turn()
  let endpoint: any,
    reads = 0,
    calls = 0
  const start = () =>
    attach(
      {
        get: (name) =>
          name === 'agentDefaultModel'
            ? { currentSelection: () => ({ model: 'synthetic', provider: 'fake' }) }
            : undefined,
        on() {},
        effect() {},
        tools: { register() {} },
        systemPrompt: { context() {} },
        sessionQuery: {
          listSessions: async () => [{ header: session }],
          readEvent: async () => {
            throw Error('history is not a transport gap')
          },
          readSession: async () => {
            reads++
            return { session, events }
          },
        },
        connection: {
          fetch: {
            register(handler) {
              endpoint = handler
              return () => {}
            },
          },
        },
        llm: {
          prepareCall: async (config) => {
            calls++
            assert.equal(config.model, 'synthetic')
            return {
              config,
              async *stream(request) {
                assert.doesNotMatch(JSON.stringify(request), /opaque-synthetic-session|fixture|示例号/)
                yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(verified) } }
                yield { type: 'finish', reason: { kind: 'stop' } }
              },
            }
          },
        },
      },
      dir,
      'http://127.0.0.1:9',
    )
  for (let i = 1; i <= 2; i++) {
    const stop = start()
    try {
      for (let j = 0; reads < i && j < 100; j++) await wait(20)
      assert.equal(reads, i)
      const r = await endpoint.fetch(
        new Request('http://localhost/api/synap/local', {
          method: 'POST',
          headers: { 'x-synap-panel': '1' },
          body: JSON.stringify({ op: 'read', q: '' }),
        }),
      )
      const p = await r.json()
      assert.equal(p.online, false)
      assert.equal(p.history.rows[0].state, 'done')
      assert.equal(p.history.remaining, p.history.allowance - 1)
      assert.equal(p.stats.personal, 0)
      assert.equal(p.stats.sending, 0)
      assert.equal(p.stats.pending, 0)
      assert.equal(calls, 1)
      assert.doesNotMatch(JSON.stringify(p), /opaque-synthetic-session|fixture|示例号/)
    } finally {
      await stop()
    }
  }
})
