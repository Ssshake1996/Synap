import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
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
const root = () => mkdtempSync(join(tmpdir(), 'synap-test-'))
test('Two PCs, actual HTTP + PostgreSQL + MCP, revisions, no duplicate bodies, deletion and offline replay', async (t) => {
  const folder = root()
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
  await A.run()
  assert.equal(A.online, true)
  assert.equal(a.panel().stats.sent, 1)
  assert.equal(a.panel().stats.sending, 0)
  assert.equal(a.browse().stats.queued, 0)
  assert.equal((await db.search('order')).length, 0)
  assert.equal(await B.recall('before', '单跑正常一起跑失败', 2000), '')
  const publish = async () => ({ decision: 'publish' as const, target: null })
  assert.equal(await db.process(publish), 1)
  const first = (await db.search('order'))[0]
  assert(first)
  assert.match(await B.recall('after', '单跑正常一起跑失败', 2000), /共享状态/)
  assert.equal(await B.recall('after', '单跑正常一起跑失败', 2000), '')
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
  assert(
    (await db.queue()).reports.some((x) => x.id === first.id && x.rev === 1 && x.reason === 'evidence_lost'),
  )
  assert.equal((await db.get(first.id)).revision, 1)
  assert.equal(await B.recall('different', '无法控制顺序，单跑正常', 2000), '')
  const client = new Client({ name: 'fixture', version: '1.0.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
  t.after(() => client.close())
  assert.deepEqual((await client.listTools()).tools.map((x) => x.name).sort(), [
    'knowledge_get',
    'knowledge_hypotheses',
    'knowledge_plan',
    'knowledge_related',
    'knowledge_report',
    'knowledge_search',
  ])
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args })
    assert(!r.isError, JSON.stringify(r))
    return r.structuredContent as any
  }
  assert.equal((await tool('knowledge_search', { problem: 'order' })).methods[0].id, first.id)
  assert((await tool('knowledge_related', { id: first.id })).graph.length >= 6)
  assert.equal(
    (await tool('knowledge_report', { id: first.id, revision: 1, reason: 'wrong' })).state,
    'reported',
  )
  await A.run()
  await B.run()
  events(b, 'two')
  await b.drain(model)
  await B.run()
  assert.equal(requests.filter((x) => x === '/v1/proposals').length, 1)
  events(a, 'one', '更新对照，换成等时等待仍然失败', true)
  await a.drain(model)
  await A.run()
  await db.process(publish)
  assert.equal((await db.get(first.id))?.revision, 2)
  assert.equal(await db.get(first.id, 1), null)
  assert.equal(
    (await db.related(first.id)).graph.some((r) => r.dst === 'action:timing'),
    true,
  )
  assert(!requests.join(' ').includes('sentinel'))
  const n = requests.length
  events(a, 'private', '#仅本地 单跑组合测试')
  await a.drain(() => {
    throw Error('private extraction')
  })
  assert.equal(await A.recall('private', '单跑测试', 2000), '')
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
  const resp = await fetch(url + '/v1/proposals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      installation: randomUUID(),
      items: [{ requestId: randomUUID(), method: { ...card, raw: 'private' } }],
    }),
  })
  assert.equal(resp.status, 400)
  assert.equal((await fetch(url + '/health', { headers: { Origin: 'https://invalid.example' } })).status, 403)
  assert.equal((await fetch(url + '/v1/admin', { method: 'POST' })).status, 404)
})
test('Crash replay, branch privacy, no false success, late result cancelled', async () => {
  const f = join(root(), 'x.sqlite')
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
test('Scheduled evolution: narrow, re-review, keep lineage, isolate and ban while revision in flight', async (t) => {
  const folder = root(),
    db = await Catalog.open(folder)
  t.after(() => db.store.close())
  const publish = async () => ({ decision: 'publish' as const, target: null })
  await db.submit({ requestId: randomUUID(), method: { ...card, preconditions: ['serial'] } }, randomUUID())
  await db.process(publish)
  const m = (await db.search('order'))[0]
  await db.report(m.id, 1, 'missing_condition')
  assert.equal(await maintain(db, async () => ({ action: 'narrow', condition: 'isolate' })), 1)
  assert.equal((await db.get(m.id)).revision, 1)
  await db.process(publish)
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
  await db.submit(
    { requestId: randomUUID(), method: revision, base: { id: m.id, revision: 5 } },
    randomUUID(),
  )
  await db.process(async () => {
    await db.govern(m.id, 'delete', 5)
    return publish()
  })
  assert.equal(await db.get(m.id), null)
  assert.equal((await db.history(m.id)).length, 0)
  assert.equal((await db.submit({ requestId: randomUUID(), method: revision }, randomUUID())).state, 'banned')
})

test('Restore an older database with a current ban ledger before accepting requests', async () => {
  const folder = root(),
    backup = root(),
    archive = join(root(), 'ledger')
  let db = await Catalog.open(folder, undefined, archive)
  const requestId = randomUUID()
  await db.submit({ requestId, method: card }, randomUUID())
  await db.decide(requestId, { decision: 'publish', target: null }, 'operator')
  const first = (await db.search('order'))[0]
  const { epoch } = await db.bootstrap()
  await db.store.close()
  cpSync(join(folder, 'postgres'), join(backup, 'postgres'), { recursive: true })
  db = await Catalog.open(folder, undefined, archive)
  await db.govern(first.id, 'delete', 1)
  await db.store.close()
  await assert.rejects(() => Catalog.open(backup, undefined, join(root(), 'missing'), true))
  db = await Catalog.open(backup, undefined, archive, true)
  try {
    assert.notEqual((await db.bootstrap()).epoch, epoch)
    assert.equal(await db.get(first.id), null)
    assert.equal((await db.submit({ requestId: randomUUID(), method: card }, randomUUID())).state, 'banned')
    assert.equal((await db.submit({ requestId: randomUUID(), method: revision }, randomUUID())).state, 'hold')
    await assert.rejects(() => db.restore(first.id, 2, 1))
    assert.equal((await db.stats()).methods[0].state, 'deleted')
  } finally {
    await db.store.close()
  }
})
test('20 offline sessions, deterministic crash/reopen, one team submission, no method mining of greetings', async (t) => {
  const dir = root(),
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
    if (r.url === '/v1/proposals') submitted++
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
  assert.equal((await db.queue()).pending.length, 1)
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
  assert.equal((await db.queue()).pending.length, 1)
  events(peer, 'next')
  events(peer, 'next', '用例单跑通过但整组失败', true)
  assert.equal(peer.panel().stats.pending, 1)
  peer.protect('next')
  assert.equal(peer.panel().stats.pending, 0)
})
