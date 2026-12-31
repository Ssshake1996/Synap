import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { reviewSenses } from '../src/server/senses.js'
import { networkView } from '../src/shared/network.js'
import { testDir } from './temp.js'
import { Catalog } from '../src/server/catalog.js'
import { execute } from '../src/server/control.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { Methods } from '../src/dsh/service.js'
import { httpServer } from '../src/server/http.js'
import { listenForTest } from '../scripts/test-loopback.js'
import { declareTerm } from '../evals/concept-index.js'
import { TeamNetwork } from '../src/server/network.js'
import { describeUsage, type Usage } from '../src/shared/usage.js'
const [name, one, two, other] = JSON.parse(
  readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'),
)['concept-merge']
const same = async ({ left, right }: any) => ({
  verdict: 'same',
  left: left.value ?? left.role,
  right: right.value ?? right.role,
})
const declaration = (value: string, project = '批处理') => ({
  origin: randomUUID(),
  request: randomUUID(),
  at: Date.now(),
  claim: { kind: 'definition', subject: name, project, predicate: '表示', value, related: [], condition: '' },
})
test('the shared graph links concepts through actual different checks and precise references, without synthetic shortcuts', async (t) => {
  const db = await Catalog.open(testDir()),
    network = new TeamNetwork(db)
  t.after(() => db.store.close())
  const submit = (x: string, y: string, related: string[] = []) => {
    const d = declaration(y)
    return db.claims.submit({ ...d, claim: { ...d.claim, subject: x, related } })
  }
  await submit('批次', '工作单元', [name])
  await submit(name, one, ['检查点'])
  const v = await submit('检查点', '恢复位置')
  await submit('未关联对象', '独立定义')
  const view = await network.view({})
  assert.equal(view.nodes.length, 4)
  const ref = (title: string) => view.nodes.find((x) => x.title === title)!.id
  const has = (a: string, b: string) =>
    view.edges.some((x) => x.from === ref(a) && x.to === ref(b) && x.kind === 'refers')
  assert.ok(has('批次', name) && has(name, '检查点'))
  assert.equal(view.edges.length, 2)
  assert.equal(view.nodes.find((x) => x.title === '未关联对象')?.degree, 0)
  assert.equal((await network.view({ q: '检查点' })).focus, ref('检查点'))
  await db.claims.govern({ id: v.id, rev: 1, action: 'delete' })
  const next = await network.view({})
  // Withdrawal also stales both dependent revisions. Only the unrelated entry survives.
  assert.equal(next.edges.length, 0)
  assert.deepEqual(
    next.nodes.map((x) => x.title),
    ['未关联对象'],
  )
  assert.ok(!next.nodes.some((x) => x.title === '检查点'))
  assert.ok((await network.view({ focus: ref('检查点') })).stale)
})
test('concept-merge: reindex surviving old rows, deduplicate publishers, audit, split and withdraw over MCP and sync', async (t) => {
  const db = await Catalog.open(testDir()),
    c = db.claims,
    server = httpServer(db)
  await listenForTest(server)
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const l = new Personal(':memory:'),
    client = new Sync(l, url)
  t.after(async () => {
    await client.finish()
    l.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  const a = await c.submit(declaration(one)),
    b = await c.submit(declaration(two))
  assert.equal((await c.submit(declaration(one))).status, 'exists')
  await client.run()
  declareTerm(l, 'first', '批处理', one)
  declareTerm(l, 'second', '批处理', two)
  await client.run()
  const mcp = new Methods(url, l.library)
  await mcp.discover()
  const lookup = () => mcp.call('knowledge_scoped', { purpose: 'explain', project: '批处理', terms: [name] })
  assert.equal((await lookup()).explanation.status, 'alternatives')
  await db.store.write((q) => q('UPDATE knowledge SET senses=NULL'))
  await c.recover(false)
  assert.equal(await c.senses.run(1, same), 1)
  assert.equal(await c.senses.run(1, same), 0)
  const merged = (await lookup()).explanation
  assert.equal(merged.status, 'single')
  assert.equal(merged.entries.length, 1)
  assert.deepEqual([merged.entries[0].id, merged.entries[0].equivalents[0].id].sort(), [a.id, b.id].sort())
  await client.run()
  declareTerm(l, 'offline', '离线', '只保留在个人列表', '禁止上行的样例')
  const graph = () => client.network({})
  const shared = await graph()
  assert.equal(shared.nodes.length, 1)
  assert.equal(shared.nodes[0].review, 'same')
  assert.equal(shared.nodes[0].records.length, 2)
  assert.doesNotMatch(JSON.stringify(shared), /禁止上行的样例|只保留在个人列表|origin|request/)
  l.run("DELETE FROM scope_queue WHERE s='offline'")
  const pair = { name, a: a.id, ar: 1, b: b.id, br: 1 }
  await execute(db, { op: 'sense', value: { ...pair, result: 'split' } })
  await client.run()
  assert.equal((await lookup()).explanation.status, 'alternatives')
  assert.equal((await graph()).nodes.filter((x) => x.kind === 'meaning').length, 2)
  assert.equal(await c.senses.run(5, same), 0)
  await execute(db, { op: 'sense', value: { ...pair, result: 'same' } })
  await c.govern({ id: b.id, rev: 1, action: 'hide' })
  await assert.rejects(execute(db, { op: 'sense', value: { ...pair, result: 'same' } }))
  await client.run()
  assert.equal((await graph()).nodes[0].records.length, 1)
  assert.equal((await lookup()).explanation.entries[0].equivalents, undefined)
  assert.equal(l.get('SELECT count(*) n FROM scope_cache').n, 1)
})
test('same spelling is insufficient and a model cannot cross a scope or overwrite a newer revision', async (t) => {
  const db = await Catalog.open(testDir()),
    c = db.claims
  t.after(() => db.store.close())
  const a = await c.submit(declaration(one))
  const b = await c.submit(declaration(other, '动画合成'))
  await c.senses.run(4, same)
  assert.equal((await c.senses.list())[0].result, 'uncertain')
  await assert.rejects(c.senses.decide({ name, a: a.id, ar: 1, b: b.id, br: 1, result: 'same' }))
  await c.govern({ id: b.id, rev: 1, action: 'delete' })
  const d = await c.submit(declaration(two))
  await c.senses.run(4, async (pair) => {
    await c.govern({ id: d.id, rev: 1, action: 'hide' })
    return same(pair)
  })
  assert.deepEqual(await c.senses.list(), [])
})
test('coordinated usage checks stay tentative and negative evidence remains separate after a review', async (t) => {
  const db = await Catalog.open(testDir()),
    c = db.claims
  t.after(() => db.store.close())
  const add = (action: string, negative = false) => {
    const usage: Usage = {
      role: '资源',
      peer: '访问组',
      term: 'lun',
      need: 'identity',
      offers: 'scope',
      basis: 'bound_read',
      negative,
      action,
      check: '核对映射关系',
      guard: '缺少结果先停止',
    }
    const input = {
      request: randomUUID(),
      origin: randomUUID(),
      at: Date.now(),
      lead: { grade: 'hypothesis', usage, summary: describeUsage(usage) },
    }
    return { input, post: c.submitLead(input) }
  }
  const a = add('映射'),
    b = add('复核')
  await Promise.all([a.post, b.post])
  await c.senses.run(10, same)
  const r = await c.lookup({ terms: ['LUN'], purpose: 'explain' })
  assert.equal(r.senses?.[0].result, 'same')
  assert.ok(r.pending?.every((x) => x.status === '待验证'))
  await add('映射', true).post
  await c.senses.run(10, same)
  await c.senses.run(10, same)
  assert.equal((await c.senses.list()).filter((x) => x.result === 'same').length, 1)
  await c.retract({ origin: a.input.origin, correct: a.input.request })
  assert.ok(
    !(await c.lookup({ terms: ['LUN'], purpose: 'explain' })).senses?.some((x) => x.result === 'same'),
  )
})

test('the Agent sees only shared projections, bad answers stop, operator split wins against a late verdict', async (t) => {
  const db = await Catalog.open(testDir()),
    c = db.claims
  const requests: any[] = []
  const model = createServer(async (req, res) => {
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const parsed = JSON.parse(Buffer.concat(parts).toString())
    const pair = JSON.parse(parsed.messages[1].content)
    requests.push(pair)
    const verdict =
      requests.length === 1
        ? { verdict: 'same', left: '无根据的结论', right: pair.right.value }
        : await same(pair)
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(verdict) } }] }))
  })
  await listenForTest(model)
  t.after(async () => {
    model.closeAllConnections()
    model.close()
    await db.store.close()
  })
  const inspect = reviewSenses(
    'http://127.0.0.1:' + (model.address() as any).port + '/v1/chat/completions',
    'fixture',
  )
  const a = await c.submit(declaration(one)),
    b = await c.submit(declaration(two))
  await c.senses.run(3, inspect)
  assert.equal(requests.length, 1)
  assert.doesNotMatch(JSON.stringify(requests), /request|origin|[0-9a-f]{8}-[0-9a-f]{4}-/i)
  assert.equal((await c.senses.list())[0].result, 'uncertain')
  await c.govern({ id: b.id, rev: 1, action: 'keep' })
  await c.senses.run(3, inspect)
  assert.equal((await c.senses.list())[0].result, 'same')
  await c.govern({ id: b.id, rev: 2, action: 'keep' })
  await c.senses.run(3, async (input) => {
    await c.senses.decide({ a: a.id, ar: 1, b: b.id, br: 3, name, result: 'split' })
    return inspect(input)
  })
  assert.equal((await c.senses.list())[0].result, 'split')
  assert.equal((await c.senses.status()).attempts, 3)
  assert.equal(await c.senses.run(3, inspect), 0)
})
test('split and missing pair override indirect agreement, new counterevidence disarms existing review', async (t) => {
  const db = await Catalog.open(testDir()),
    c = db.claims,
    net = new TeamNetwork(db)
  t.after(() => db.store.close())
  const query = { purpose: 'explain', project: '批处理', terms: [name] }
  const [a, b, d] = await Promise.all([one, two, other].map((x) => c.submit(declaration(x))))
  const pair = (x: any, y: any, result: string) =>
    c.senses.decide({ name, a: x.id, ar: 1, b: y.id, br: 1, result })
  await pair(a, b, 'same')
  await pair(b, d, 'same')
  await pair(a, d, 'split')
  const view = await net.view({})
  assert.equal(view.nodes.filter((n) => n.kind === 'concept').length, 1)
  assert.equal(view.nodes.filter((n) => n.kind === 'meaning').length, 2)
  assert.equal((await c.lookup(query)).explanation?.status, 'alternatives')
  const source = declaration('排除该含义')
  await c.submit({ ...source, claim: { ...source.claim, kind: 'counterexample' } })
  assert.equal((await c.lookup(query)).state, 'conflict')
  assert.equal((await net.view({})).nodes.filter((n) => n.kind === 'meaning').length, 3)
  await assert.rejects(pair(a, b, 'same'))
})
test('a high-degree team term is searchable across pages, neighbors are reachable and stale requests fail closed', async (t) => {
  const db = await Catalog.open(testDir()),
    net = new TeamNetwork(db)
  t.after(() => db.store.close())
  const seed = await db.claims.submit(declaration(one))
  for (let i = 0; i < 132; i++) {
    const x = declaration('步骤' + i)
    await db.claims.submit({ ...x, claim: { ...x.claim, subject: '流程' + i, related: [name] } })
  }
  const graph = networkView.parse(await net.view({}))
  assert.equal(graph.total, 133)
  assert.equal(graph.nodes.length, 120)
  const focus = graph.nodes.find((n) => n.title === name)!.id
  const pages = await Promise.all([0, 1].map((page) => net.view({ focus, page })))
  assert.equal(new Set(pages.flatMap((p) => p.nodes.map((n) => n.id))).size, 133)
  assert.equal(pages[0].pages, 2)
  assert.equal((await net.view({ q: '流程131' })).nodes[0].title, '流程131')
  await assert.rejects(net.view({ q: 'https://example.invalid' }))
  await assert.rejects(net.view({ s: 'untrusted' }))
  await db.claims.govern({ id: seed.id, rev: 1, action: 'hide' })
  assert.equal((await net.view({ focus })).nodes.length, 0)
})
test('a check links two uses and a shared workflow without leaking instance data or promoting the actions', async (t) => {
  const db = await Catalog.open(testDir()),
    net = new TeamNetwork(db)
  t.after(() => db.store.close())
  const add = async (term: 'ttl' | 'redis', action: string) => {
    const usage: Usage = {
      role: '缓存项',
      action,
      peer: '源端',
      need: 'identity',
      offers: 'state',
      guard: '身份不明时停止',
      negative: false,
      term,
      check: '核对剩余时间',
      basis: 'bound_read',
      detail: { terms: [term], operation: action, condition: '切换后', verify: '核对剩余时间' },
      ...(term === 'ttl'
        ? {
            workflow: {
              steps: [
                { op: 'read', fn: 1, inputs: [], outputs: [1] },
                { op: 'read', fn: 1, inputs: [], outputs: [1] },
              ],
              links: [{ from: 1, to: 2, kind: 'compare', source: 1, target: 1 }],
              gate: {
                checks: [1],
                missing: 'request_observation',
                different: 'stop',
                same: 'verify_independently',
              },
            },
          }
        : {}),
    }
    return db.claims.submitLead({
      request: randomUUID(),
      origin: randomUUID(),
      at: Date.now(),
      lead: { grade: 'hypothesis', usage, summary: describeUsage(usage) },
    })
  }
  await add('ttl', '比对时限')
  const b = await add('redis', '检查缓存')
  const graph = networkView.parse(await net.view({}))
  const checks = graph.nodes.filter((n) => n.kind === 'check')
  assert.equal(checks.length, 1)
  assert.equal(checks[0].degree, 3)
  assert.equal(graph.nodes.filter((n) => n.kind === 'flow').length, 1)
  assert.deepEqual(graph.nodes.find((n) => n.kind === 'flow')?.workflow?.gate.checks, [1])
  assert.ok(graph.nodes.flatMap((n) => n.records).every((r) => r.pending))
  assert.ok(graph.edges.every((e) => e.pending))
  assert.equal((await net.view({ focus: checks[0].id })).nodes.filter((n) => n.kind === 'concept').length, 2)
  await db.claims.govern({ id: b.id, rev: 1, action: 'delete' })
  assert.doesNotMatch(JSON.stringify(await net.view({})), /redis|检查缓存/i)
})
