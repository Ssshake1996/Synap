import { contextArgs } from './context.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync } from 'node:fs'
import { testDir } from './temp.js'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { attach } from '../src/dsh/host.js'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { fp, type Method } from '../src/shared/method.js'
import { type Input } from '../src/client/observe.js'

const card: Method = {
  problem: 'order',
  preconditions: ['serial', 'isolate'],
  steps: ['single', 'group'],
  branches: [{ when: 'onlyGroup', then: 'shared' }],
  verify: 'reproduce',
  stop: 'order',
}
const revision: Method = {
  ...card,
  preconditions: [...card.preconditions, 'clock'],
  steps: [...card.steps, 'wait'],
  branches: [...card.branches, { when: 'waitFails', then: 'timing' }],
}
const text = (s: string) => [{ type: 'text', text: s }]
const route = { provider: 'fixture', model: 'fake' }
function events(l: Personal, s: string, goal = '用例单跑通过但整组失败', wait = false) {
  let seq = (l.seq(s) ?? -1) + 1
  const send = (type: string, data: any) => l.ingest(s, { seq: seq++, type, data }, route)
  send('user/message', { source: { kind: 'user' }, content: text(goal) })
  if (goal.startsWith('本机版本'))
    send('tool/call', { name: 'synap_context', arguments: contextArgs({ controls: ['fact:1'] }) })
  const calls = wait ? ['等时等待后测试'] : ['单跑测试', '整组测试']
  calls.forEach((cmd, i) =>
    send('tool/call', {
      turn: 1,
      step: 1,
      callId: String(i),
      name: 'test',
      arguments: cmd + ' machine-sentinel-X',
    }),
  )
  calls.reverse().forEach((_, i) =>
    send('tool/result', {
      turn: 1,
      step: 1,
      message: {
        toolCallId: String(calls.length - 1 - i),
        content: text(i === 0 ? 'test failed' : 'test passed'),
      },
    }),
  )
  send('turn/end', { reason: { kind: 'completed' } })
}
async function model(a: Input) {
  assert(!JSON.stringify(a).includes('sentinel'))
  return {
    op: a.previous ? 'revise' : 'propose',
    evidence: a.evidence.map((_, i) => i),
    method: a.previous ? revision : card,
  }
}
test('Auto extraction defaults on, persists independently and only resumes old backlog and new turns', async (t) => {
  const file = join(testDir(), 'personal.sqlite')
  let p = new Personal(file)
  t.after(() => p.close())
  assert.equal(p.panel().autoExtract, true)
  events(p, 'saved', '本机版本为 1.0，单跑通过但整组失败')
  await p.drain(model)
  events(p, 'backlog')
  p.setAutoExtract(false)
  p.setAutoExtract(false)
  p.close()
  p = new Personal(file)
  assert.equal(p.panel().autoExtract, false)
  assert.equal(p.panel().private, false)
  events(p, 'paused', '本机版本为 2.0，单跑通过但整组失败')
  events(p, 'backlog', '本机版本为 3.0，单跑通过但整组失败')
  const original = p.seq('paused')!
  let calls = 0
  const run = () =>
    p.drain(async (input) => {
      calls++
      return model(input)
    })
  await run()
  assert.equal(calls, 0)
  assert.equal(p.panel().stats.pending, 1)
  assert.equal(p.panel().stats.sending, 1)
  assert.equal(p.panel('单跑').personal.length, 1)
  assert.equal(p.panel('版本').local.length, 1)
  assert.equal(p.get('SELECT count(*) n FROM evidence WHERE s=?', 'paused').n, 0)
  p.setAutoExtract(true)
  p.close()
  p = new Personal(file)
  assert.equal(p.autoExtract, true)
  assert.equal(p.seq('paused'), original)
  await run()
  assert.equal(calls, 1)
  assert.equal(p.panel().stats.pending, 0)
  events(p, 'paused')
  await run()
  assert.equal(calls, 2)
  assert(p.get('SELECT min(seq) n FROM evidence WHERE s=?', 'paused').n > original)
})

test('An off/on cycle aborts the entire in-flight batch without accepting late output or penalizing retry', async (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  events(p, 'a')
  events(p, 'b')
  let finish!: () => void
  const done = new Promise<void>((resolve) => {
    finish = resolve
  })
  let calls = 0
  let signal: AbortSignal | undefined
  const batch = p.drain(async (input, _, abort) => {
    signal = abort
    calls++
    await done
    return model(input)
  })
  assert.equal(signal?.aborted, false)
  p.setAutoExtract(false)
  assert.equal(signal?.aborted, true)
  p.setAutoExtract(true)
  finish()
  await batch
  assert.equal(calls, 1)
  assert.equal(p.panel().stats.pending, 2)
  assert.equal(p.panel().stats.sending, 0)
  assert.equal(p.panel().stats.personal, 0)
  assert.equal(p.get('SELECT sum(attempts+retry) n FROM issues').n, 0)
  let idle = true
  await p.drain(
    async (input) => {
      idle = false
      return model(input)
    },
    undefined,
    () => idle,
  )
  assert.equal(p.panel().stats.pending, 1)
  await p.drain(model)
  assert.equal(p.panel().stats.pending, 0)
  assert.equal(p.panel().stats.sending, 1)
})

test('A pause fences interrupted turns and historical timestamps while keeping private inheritance', async (t) => {
  const p = new Personal(':memory:')
  t.after(() => p.close())
  p.ingest('interrupted', { seq: 0, type: 'turn/start', data: {} })
  p.setAutoExtract(false)
  const time = Date.now()
  p.protect('private')
  events(p, 'private', '#仅本地 单跑通过但整组失败')
  p.ingest('partial', { seq: 0, type: 'turn/start', data: {} })
  await new Promise((resolve) => setTimeout(resolve, 5))
  p.setAutoExtract(true)
  p.register('child', 0, 'private')
  assert(p.privateMode('child'))
  p.ingest('late', {
    seq: 0,
    time,
    type: 'user/message',
    data: { source: { kind: 'user' }, content: text('本机版本为 9.2') },
  })
  for (const s of ['partial', 'interrupted', 'late', 'child']) events(p, s)
  assert.equal(p.panel().stats.pending, 0)
  assert.equal(p.panel().stats.facts, 0)
  events(p, 'partial')
  assert.equal(p.panel().stats.pending, 1)
})

test('DSH panel gates idle calls, cancels delayed preparation and fences a late gap after resume', async (t) => {
  const dir = testDir()
  const db = new Personal(join(dir, 'personal.sqlite'))
  events(db, 'pending')
  db.close()
  const hooks: Record<string, Function> = {}
  let endpoint!: { fetch: (req: Request) => Promise<Response> }
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  let resume!: () => void
  const replay = new Promise<void>((resolve) => {
    resume = resolve
  })
  const signals: AbortSignal[] = []
  let streams = 0
  const close = attach(
    {
      on: (key, fn) => {
        hooks[key] = fn
      },
      effect: () => {},
      tools: { register: () => {} },
      systemPrompt: { context: () => {} },
      connection: {
        fetch: {
          register: (handler) => {
            endpoint = handler as typeof endpoint
            return () => {}
          },
        },
      },
      llm: {
        prepareCall: async (config, signal) => {
          signals.push(signal)
          await ready
          return {
            config,
            async *stream() {
              streams++
              yield {
                type: 'block-end',
                block: { type: 'text', text: JSON.stringify({ op: 'none', evidence: [], method: null }) },
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
            },
          }
        },
      },
      sessionQuery: {
        readEvent: async () => {
          await replay
          return {
            events: [
              {
                seq: 0,
                type: 'user/message',
                data: { source: { kind: 'user' }, content: text('本机版本为 9.9') },
              },
              { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } },
            ],
          }
        },
      },
    },
    dir,
    'http://127.0.0.1:9',
  )
  t.after(async () => {
    release()
    resume()
    await close()
  })
  const api = (op: object, panel = true) =>
    endpoint.fetch(
      new Request('http://localhost/api/synap/local', {
        method: 'POST',
        headers: panel ? { 'x-synap-panel': '1' } : {},
        body: JSON.stringify(op),
      }),
    )
  const set = async (enabled: boolean) => (await api({ op: 'autoExtract', enabled })).json()
  const read = async () => (await api({ op: 'read', q: '' })).json()
  const until = async (test: () => boolean) => {
    for (let i = 0; i < 200 && !test(); i++) await wait(10)
    assert(test())
  }
  const busy = { id: 'active', seq: 0 }
  hooks['session/event'](busy, { seq: 0, type: 'turn/start', data: {} })
  for (const args of [{ op: 'library' }, { op: 'localNames', selected: 'n' + 'a'.repeat(64) }]) {
    assert.equal((await api(args, false)).status, 403)
    const result = await api(args)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(result.status, 200)
    const page = await result.json()
    if (args.op === 'library') assert.equal(page.total, 0)
    else assert.deepEqual(page.names, [])
  }
  assert.equal((await api({ op: 'localNames', selected: 'private-id' })).status, 400)
  assert.equal((await api({ op: 'library', page: -1 })).status, 400)
  assert.equal((await read()).explorer, true)
  assert.equal((await api({ op: 'autoExtract', enabled: false }, false)).status, 403)
  assert.equal((await api({ op: 'autoExtract', enabled: 'false' })).status, 400)
  assert.equal((await read()).autoExtract, true)
  await wait(80)
  assert.equal(signals.length, 0)
  hooks['session/event'](busy, { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await until(() => signals.length === 1)
  assert.equal((await set(false)).autoExtract, false)
  assert(signals[0].aborted)
  release()
  const s = { id: 'gap', seq: 0 }
  hooks['session/created'](s)
  hooks['session/event'](s, { seq: 1, type: 'turn/end', data: {} })
  await wait(160)
  assert.equal(signals.length, 1)
  assert.equal(streams, 0)
  assert.equal((await read()).stats.pending, 1)
  assert.equal((await set(true)).autoExtract, true)
  resume()
  await until(() => streams === 1)
  const panel = await read()
  assert.equal(panel.stats.facts, 0)
  assert.equal(panel.stats.pending, 0)
  assert.equal(signals.length, 2)
})

test('Two PCs, actual HTTP + PostgreSQL + MCP, revisions, no duplicate bodies, deletion and offline replay', async (t) => {
  const folder = testDir()
  const db = await Catalog.open(folder)
  const http = httpServer(db)
  const requests: string[] = []
  http.prependListener('request', (r) => {
    requests.push(r.url || '')
    r.on('data', (c) => requests.push(String(c)))
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const url = 'http://127.0.0.1:' + (http.address() as any).port
  const a = new Personal(':memory:'),
    b = new Personal(':memory:'),
    offline = new Personal(':memory:')
  t.after(async () => {
    a.close()
    b.close()
    offline.close()
    http.closeAllConnections()
    http.close()
    await db.store.close()
  })
  const A = new Sync(a, url),
    B = new Sync(b, url)
  events(a, 'one', '本机版本为 machine-sentinel-X，单跑通过整组失败')
  await a.drain(model)
  assert.equal(a.browse().stats.queued, 1)
  assert.equal(a.browse('本机').local.length, 1)
  // Server commits, but the first receipt is lost before the client can persist it.
  const request = A.request.bind(A)
  A.request = async (...args) => {
    const res = await request(...args)
    if (args[0] === 'proposals') throw Error('lost ACK')
    return res
  }
  await A.run()
  assert.equal(A.online, false)
  assert.equal(a.browse().stats.queued, 1)
  assert.equal(a.panel().stats.sent, 0)
  A.request = request
  a.setAutoExtract(false)
  await A.run()
  a.setAutoExtract(true)
  assert.equal(A.online, true)
  assert.equal(a.panel().stats.sent, 1)
  assert.equal(a.panel().stats.sending, 0)
  assert.equal(a.browse().stats.queued, 0)
  assert.equal((await db.search('order')).length, 1)
  assert.match(
    await B.recall('before', { goals: [{ kind: 'question', problem: 'order' }] }, 2000),
    /共享状态/,
  )
  const first = (await db.search('order'))[0]
  assert(first)
  b.setAutoExtract(false)
  assert.match(await B.recall('after', { goals: [{ kind: 'question', problem: 'order' }] }, 2000), /共享状态/)
  assert.equal(await B.recall('after', { goals: [{ kind: 'question', problem: 'order' }] }, 2000), '')
  b.setAutoExtract(true)
  b.ingest(
    'after',
    {
      seq: 0,
      type: 'user/message',
      data: { source: { kind: 'user' }, content: text('按刚才团队方法复测仍旧失败，这个结论不对') },
    },
    route,
  )
  b.ingest('after', { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } }, route)
  await b.drain(async (input) => {
    assert.equal(fp(input.previous!), fp(card))
    return { op: 'withdraw', evidence: [0], method: null }
  })
  assert.equal(b.panel().stats.sending, 0)
  await B.run()
  assert.equal(b.panel().stats.sent, 0)
  assert(!('team' in b.panel()) && !('team' in b.panel().stats))
  assert.equal((await db.queue()).reports.length, 0)
  assert.equal((await db.get(first.id)).revision, 1)
  assert.equal(
    await B.recall(
      'different',
      { goals: [{ kind: 'question', problem: 'order', missing: ['serial'] }] },
      2000,
    ),
    '',
  )
  const client = new Client({ name: 'fixture', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
  t.after(() => client.close())
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    'knowledge_get',
    'knowledge_hypotheses',
    'knowledge_plan',
    'knowledge_related',
    'knowledge_scoped',
    'knowledge_search',
  ])
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args })
    assert(!r.isError, JSON.stringify(r))
    return r.structuredContent as any
  }
  assert.equal((await tool('knowledge_search', { problem: 'order' })).methods[0].id, first.id)
  assert((await tool('knowledge_related', { id: first.id })).graph.length >= 6)
  assert.equal((await fetch(url + '/v2/report', { method: 'POST' })).status, 404)
  await A.run()
  await B.run()
  events(b, 'two')
  await b.drain(model)
  await B.run()
  assert.equal(requests.filter((x) => x === '/v2/proposals').length, 1)
  // An unauthenticated member cannot overwrite a published method.
  const correction = { requestId: randomUUID(), method: revision, base: { id: first.id, revision: 1 } }
  assert.equal((await db.submit(correction, randomUUID())).state, 'stale')
  assert.equal((await db.submit(correction, randomUUID(), 'operator')).state, 'published')
  assert.equal((await db.get(first.id))?.revision, 2)
  assert.equal(await db.get(first.id, 1), null)
  assert.equal(
    (await db.related(first.id)).graph.some((r) => r.dst === 'action:timing'),
    true,
  )
  assert(!requests.join(' ').includes('sentinel'))
  const n = requests.length
  a.protect('private')
  events(a, 'private', '#仅本地 单跑组合测试')
  await a.drain(() => {
    throw Error('private extraction')
  })
  assert.equal(await A.recall('private', { goals: [{ kind: 'question', problem: 'order' }] }, 2000), '')
  assert.equal(requests.length, n)
  events(offline, 'late')
  await offline.drain(model)
  await db.govern(first.id, 'delete', 2)
  await B.run()
  // Put the original deletion outside the 512-change hot tail. Force two
  // historical pages and resume after the first one, before any new upload.
  await db.store.write(async (q) => {
    const [{ cursor }] = await q('SELECT cursor FROM synap_meta')
    await q(
      `WITH gone AS (
        INSERT INTO methods(id,rev,state,topic)
        SELECT gen_random_uuid(),1,'deleted','order' FROM generate_series(1,130) RETURNING id)
        INSERT INTO changes(n,id,rev,kind) SELECT $1::bigint+row_number() OVER(),id,1,'delete' FROM gone`,
      [cursor],
    )
    await q('UPDATE synap_meta SET cursor=cursor+130+512')
  })
  const cold = new Sync(offline, url)
  const firstPage = await cold.request('snapshot')
  assert.equal(firstPage.changes.length, 128)
  assert(firstPage.changes.some((c: any) => c.id === first.id && c.banned.includes(fp(card))))
  offline.apply(firstPage, true)
  assert.equal(offline.value('cold'), '1')
  assert.equal(offline.panel().stats.personal, 0)
  await new Sync(offline, url).run()
  assert.equal(offline.value('cold'), '0')
  assert.equal(offline.browse().stats.queued, 0)
  assert.equal(b.browse().stats.team, 0)
  assert.equal((await tool('knowledge_get', { id: first.id })).state, 'unavailable')
  assert.equal((await db.submit({ requestId: randomUUID(), method: card }, randomUUID())).state, 'banned')
  assert.equal((await db.submit({ requestId: randomUUID(), method: revision }, randomUUID())).state, 'banned')
  const resp = await fetch(url + '/v2/proposals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      installation: randomUUID(),
      items: [{ requestId: randomUUID(), method: { ...card, raw: 'private' } }],
    }),
  })
  assert.equal(resp.status, 400)
  assert.equal((await fetch(url + '/health', { headers: { Origin: 'https://invalid.example' } })).status, 403)
  assert.equal((await fetch(url + '/v2/admin', { method: 'POST' })).status, 404)
})
test('Crash replay, branch privacy, no false success, late result cancelled', async () => {
  const f = join(testDir(), 'x.sqlite')
  let l = new Personal(f)
  events(l, 'crash')
  l.close()
  l = new Personal(f)
  await l.drain(model)
  assert.equal(l.browse().stats.queued, 1)
  l.ingest('crash', { seq: 0, type: 'turn/end', data: {} })
  assert.throws(() => l.ingest('crash', { seq: 22, type: 'turn/end', data: {} }))
  l.protect('crash')
  l.register('child', 0, 'crash')
  assert(l.privateMode('child'))
  assert.equal(l.browse().stats.queued, 0)
  events(l, 's')
  await l.drain(async (a) => {
    l.protect('s')
    return model(a)
  })
  assert.equal(l.browse().stats.queued, 0)
  assert.equal(fp({ ...card, preconditions: [...card.preconditions].reverse() }), fp(card))
  assert.notEqual(fp({ ...card, steps: [...card.steps].reverse() }), fp(card))
  l.close()
})

import { maintain } from '../src/server/evolve.js'
test('Scheduled evolution narrows on server, keeps lineage, isolates and rejects stale revisions', async (t) => {
  const folder = testDir(),
    db = await Catalog.open(folder)
  t.after(() => db.store.close())
  await db.submit({ requestId: randomUUID(), method: { ...card, preconditions: ['serial'] } }, randomUUID())
  const m = (await db.search('order'))[0]
  await db.report(m.id, 1, 'missing_condition')
  assert.equal(await maintain(db, async () => ({ action: 'narrow', condition: 'isolate' })), 1)
  assert.equal((await db.get(m.id)).revision, 2)
  assert.equal((await db.history(m.id)).length, 2)
  await db.report(m.id, 2, 'evidence_lost')
  await maintain(db, async () => ({ action: 'isolate', condition: null }))
  assert.equal(await db.get(m.id), null)
  assert.equal((await db.queue()).hidden[0].rev, 3)
  await db.govern(m.id, 'keep', 3)
  assert.equal(await db.restore(m.id, 4, 1), 5)
  assert.deepEqual((await db.get(m.id)).method.preconditions, ['serial'])
  await assert.rejects(() => db.restore(m.id, 4, 2))
  await db.govern(m.id, 'delete', 5)
  assert.equal(
    (
      await db.submit(
        { requestId: randomUUID(), method: revision, base: { id: m.id, revision: 5 } },
        randomUUID(),
        'operator',
      )
    ).state,
    'stale',
  )
  assert.equal(await db.get(m.id), null)
  assert.equal((await db.history(m.id)).length, 0)
  assert.equal((await db.submit({ requestId: randomUUID(), method: card }, randomUUID())).state, 'banned')
})

test('Restore an older database with a current ban ledger before accepting requests', async () => {
  const folder = testDir(),
    backup = testDir(),
    archive = join(testDir(), 'ledger')
  let db = await Catalog.open(folder, undefined, archive)
  const requestId = randomUUID()
  await db.submit({ requestId, method: card }, randomUUID())
  const first = (await db.search('order'))[0]
  const { epoch } = await db.bootstrap()
  await db.store.close()
  cpSync(join(folder, 'postgres'), join(backup, 'postgres'), { recursive: true })
  db = await Catalog.open(folder, undefined, archive)
  await db.govern(first.id, 'delete', 1)
  await db.store.close()
  await assert.rejects(() => Catalog.open(backup, undefined, join(testDir(), 'missing'), true))
  db = await Catalog.open(backup, undefined, archive, true)
  try {
    assert.notEqual((await db.bootstrap()).epoch, epoch)
    assert.equal(await db.get(first.id), null)
    assert.equal((await db.submit({ requestId: randomUUID(), method: card }, randomUUID())).state, 'banned')
    assert.equal(
      (await db.submit({ requestId: randomUUID(), method: revision }, randomUUID())).state,
      'published',
    )
    await assert.rejects(() => db.restore(first.id, 2, 1))
    assert.deepEqual((await db.stats()).methods.map((r) => r.state).sort(), ['active', 'deleted'])
  } finally {
    await db.store.close()
  }
})
test('20 offline sessions, deterministic crash/reopen, one team submission, no method mining of greetings', async (t) => {
  const dir = testDir(),
    file = join(dir, 'client.sqlite')
  let p = new Personal(file)
  for (let i = 0; i < 20; i++)
    events(p, 'offline-' + i, '本机版本为 offline-sentinel-' + i + '，单跑通过但整组失败')
  p.ingest('greeting', {
    seq: 0,
    type: 'user/message',
    data: { source: { kind: 'user' }, content: text('谢谢') },
  })
  p.ingest('greeting', { seq: 1, type: 'turn/end', data: { reason: { kind: 'completed' } } })
  const offline = new Sync(p, 'http://127.0.0.1:1')
  assert.equal(p.panel().stats.pending, 20)
  assert.equal(p.panel().pending.length, 20)
  await p.drain(model)
  await offline.run()
  assert.equal(offline.online, false)
  assert.equal(p.browse('本机').local.length, 20)
  p.close()
  p = new Personal(file)
  for (let i = 0; i < 3; i++) await p.drain(model)
  const dashboard = p.panel()
  assert.equal(dashboard.stats.pending, 0)
  assert.equal(dashboard.stats.sending, 1)
  assert.equal(dashboard.stats.personal, 1)
  assert.equal(dashboard.stats.sent, 0)
  assert.equal(dashboard.sending.length, 1)
  assert.equal(dashboard.personal.length, 1)
  assert.equal(p.browse().stats.queued, 20)
  assert.equal(p.browse().stats.counts.extractions, 20)
  const db = await Catalog.open(dir),
    http = httpServer(db)
  let submitted = 0
  http.on('request', (r) => {
    if (r.url === '/v2/proposals') submitted++
  })
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  t.after(async () => {
    p.close()
    http.closeAllConnections()
    http.close()
    await db.store.close()
  })
  const online = new Sync(p, 'http://127.0.0.1:' + (http.address() as any).port)
  await online.run()
  assert.equal(online.online, true)
  assert.equal(p.browse().stats.queued, 0)
  assert.equal((await db.queue()).pending.length, 0)
  assert.equal((await db.queue()).active.length, 1)
  assert.equal(submitted, 1)
  assert.equal(p.panel().stats.sent, 1)
  assert.equal(p.panel().stats.sending, 0)
  // Another installation races with a stale preflight and must not get credit for this receipt.
  const peer = new Personal(':memory:')
  t.after(() => peer.close())
  events(peer, 'peer')
  await peer.drain(model)
  const other = new Sync(peer, 'http://127.0.0.1:' + (http.address() as any).port)
  const original = other.request.bind(other)
  other.request = async (...args) => (args[0] === 'check' ? { [fp(card)]: 'missing' } : original(...args))
  await other.run()
  assert.equal(other.online, true)
  assert.equal(peer.panel().stats.sent, 0)
  assert.equal(peer.panel().stats.sending, 0)
  assert.equal(peer.panel().stats.personal, 1)
  assert.equal((await db.queue()).pending.length, 0)
  assert.equal((await db.queue()).active.length, 1)
  events(peer, 'next')
  events(peer, 'next', '用例单跑通过但整组失败', true)
  assert.equal(peer.panel().stats.pending, 1)
  peer.protect('next')
  assert.equal(peer.panel().stats.pending, 0)
})
