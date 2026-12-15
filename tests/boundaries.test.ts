import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'
import { readFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:http'
import { observation, eligible, validated, type Input } from '../src/client/observe.js'
import { attach } from '../src/dsh/host.js'
import { reviewWithModel, auditWithModel } from '../src/server/reviewer.js'

test('Fail closed on false successes, unsupported steps, self-citation and mixed output', () => {
  const obs = (s: string) => observation(s, 'tool', 1, ['assert'])
  for (const text of [
    '0 passed',
    '0 tests run',
    'no tests found',
    '未执行',
    '不通过',
    'test failed 0 passed',
    'pass # fail 1',
    '验证成功但仍然失败',
  ]) {
    assert(!obs(text).result.includes('positive'), text)
  }
  assert.deepEqual(obs('10 passed, 0 failed').result, ['positive'])
  assert.deepEqual(obs('# pass 30\n# fail 0').result, ['positive'])
  assert(!eligible([obs('test passed'), obs('test passed')], 0, null))
  const input: Input = {
    topic: 'order',
    previous: null,
    newFrom: 1,
    evidence: [
      { ...obs('pass'), action: ['single'] },
      { ...obs('failed'), action: ['group'] },
      observation('等时等待', 'summary', 2),
    ],
  }
  const card = {
    problem: 'order',
    preconditions: ['serial', 'clock'],
    steps: ['single', 'group', 'wait'],
    branches: [{ when: 'onlyGroup', then: 'shared' }],
    verify: 'reproduce',
    stop: 'order',
  }
  assert.throws(() => validated(input, { op: 'propose', evidence: [0, 1, 2], method: card }), /unobserved/)
  assert.throws(() => validated(input, { op: 'propose', evidence: [0, 2], method: card }), /missing/)
})
test('DSH slots, icon, locale and disposal contract in an isolated frame', () => {
  const slots: any[] = [],
    hooks: any[] = [],
    clean: any[] = []
  const loader = {
    load(m: any) {
      const mod = m.factory((id: string) => {
        assert.equal(id, 'react')
        return { createElement: (type: string, props: unknown) => ({ type, props }) }
      })
      mod.apply({
        effect: (f: Function) => f(),
        locale: {
          register: (ns: string, x: any) => {
            assert(x.zh.team && x.en.team)
          },
          bind: () => (s: string) => s,
        },
        slots: {
          inject: (name: string, cb: Function) => hooks.push([name, cb]),
          register: (opts: any, fn: Function) => {
            slots.push({ opts, fn })
            return () =>
              slots.splice(
                slots.findIndex((s) => s.opts === opts),
                1,
              )
          },
        },
      })
    },
  }
  runInNewContext(readFileSync('plugin/client.js', 'utf8'), { window: { __ModuleLoader__: loader } })
  for (let i = 0; i < 2; i++) {
    for (const [, cb] of hooks) clean.push(cb())
    assert.equal(slots.length, 2)
    assert.equal(slots[0].opts.key, slots[1].opts.id)
    assert.equal(slots[1].fn({ size: 16, active: true }).props.width, 16)
    for (const off of clean.splice(0)) off()
    assert.equal(slots.length, 0)
  }
})
test('Live event gap uses the missing range, preserves private switch and keeps fact queries local', async () => {
  const handlers: Record<string, Function> = {}
  let reads = 0,
    endpoint: any
  const ctx = {
    on: (k: string, f: Function) => (handlers[k] = f),
    connection: {
      fetch: {
        register: (x: any) => {
          endpoint = x
          return () => {}
        },
      },
    },
    systemPrompt: { context: () => {} },
    tools: { register: () => {} },
    llm: {},
    sessionQuery: {
      readEvent: async ({ seq, after }: any) => {
        assert.equal(seq, 8)
        assert.equal(after, 1)
        reads++
        return {
          events: [
            {
              seq: 8,
              type: 'user/message',
              data: { source: { kind: 'user' }, content: [{ type: 'text', text: '#仅本地 本机版本为 2.5' }] },
            },
            { seq: 9, type: 'turn/end', data: { reason: { kind: 'completed' } } },
          ],
        }
      },
    },
  }
  const original = globalThis.fetch
  let remote = 0
  globalThis.fetch = async () => {
    remote++
    throw Error('offline')
  }
  const close = attach(ctx as any, mkdtempSync(join(tmpdir(), 'synap-events-')), 'http://127.0.0.1:9')
  try {
    const s = { id: 's', seq: 8 }
    handlers['session/created'](s)
    handlers['session/event'](s, { seq: 9, type: 'turn/end', data: {} })
    await wait(1)
    assert.equal(reads, 1)
    const n = remote
    const r = await endpoint.fetch(
      new Request('http://localhost/api/synap/local', {
        method: 'POST',
        headers: { 'x-synap-panel': '1' },
        body: JSON.stringify({ op: 'read', q: '版本' }),
      }),
    )
    assert.equal((await r.json()).local.length, 1)
    const panel = (data: unknown, headers: Record<string, string> = {}) =>
      endpoint.fetch(
        new Request('http://localhost/api/synap/local', {
          method: 'POST',
          headers: { 'x-synap-panel': '1', ...headers },
          body: JSON.stringify(data),
        }),
      )
    const summary = await (await panel({ op: 'read', q: '版本', includeFacts: false })).json()
    assert.equal(summary.local.length, 0)
    assert.equal(summary.stats.facts, 1)
    const paged = await (await panel({ op: 'read', q: '版本' }, { 'x-synap-facts': 'paged' })).json()
    assert.equal(paged.local.length, 0)
    assert.equal(paged.stats.facts, 1)
    const facts = await panel({ op: 'facts', q: '版本', group: 'software', page: 0 })
    assert.equal(facts.headers.get('cache-control'), 'no-store')
    assert.equal((await facts.json()).items.length, 1)
    assert.equal((await panel({ op: 'facts', q: '版本', group: 'invalid', page: 0 })).status, 400)
    assert.equal((await panel({ op: 'facts', q: '版本', group: 'all', page: -1 })).status, 400)
    assert.equal(remote, n)
  } finally {
    await close()
    globalThis.fetch = original
  }
})
test('Server model transport uses a local chat-completions fixture and checks both response schemas', async (t) => {
  let calls = 0
  const server = createServer(async (req, res) => {
    let s = ''
    for await (const c of req) s += c
    assert.equal(JSON.parse(s).model, 'test')
    const reply =
      calls++ === 0
        ? { decision: 'hold', target: null }
        : calls === 2
          ? { action: 'keep', condition: null }
          : { decision: 'delete' }
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }))
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const url = 'http://127.0.0.1:' + (server.address() as any).port + '/v1/chat/completions'
  const review = reviewWithModel(url, 'test')
  assert.equal((await review({} as any)).decision, 'hold')
  assert.equal((await auditWithModel(url, 'test')({} as any)).action, 'keep')
  await assert.rejects(() => review({} as any))
  assert.equal(calls, 3)
})
