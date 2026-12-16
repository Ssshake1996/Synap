import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { Catalog } from '../src/server/catalog.js'
import { embeddingProvider } from '../src/server/embedding.js'
import { discoverWithModel } from '../src/server/discovery.js'
import { httpServer } from '../src/server/http.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { observation } from '../src/client/observe.js'
import { intents } from '../src/client/intent.js'
import { authorize, consent, trialState } from '../src/client/trial.js'
import { methodTerms, type Method } from '../src/shared/method.js'
import { goals, trial } from '../src/shared/plan.js'
import { operatorServer } from '../src/server/console.js'

const A: Method = {
  problem: 'order',
  preconditions: ['serial', 'clock', 'isolate'],
  steps: ['single', 'group', 'reverse', 'wait'],
  branches: [
    { when: 'onlyGroup', then: 'shared' },
    { when: 'waitFails', then: 'timing' },
  ],
  verify: 'reproduce',
  stop: 'order',
}
const B: Method = {
  problem: 'slow',
  preconditions: ['clock', 'compare'],
  steps: ['baseline', 'stages', 'sample'],
  branches: [{ when: 'timeout', then: 'logs' }],
  verify: 'baseline',
  stop: 'incomparable',
}
const C: Method = {
  problem: 'cache',
  preconditions: ['observe'],
  steps: ['inspect', 'cache', 'consistency'],
  branches: [{ when: 'stale', then: 'refresh' }],
  verify: 'readback',
  stop: 'unknown',
}
const query = '单跑通过，整组失败，等时等待后也会失败，如何排查超时和缓存过期？'
const root = () => mkdtempSync(join(tmpdir(), 'synap-rel-'))
async function publish(db: Catalog, method: Method) {
  const requestId = randomUUID()
  assert.equal((await db.submit({ requestId, method }, randomUUID())).state, 'published')
  return { id: (await db.status([], [requestId])).receipts[0].target, revision: 1 }
}
async function listen(server: ReturnType<typeof createServer>) {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return 'http://127.0.0.1:' + (server.address() as any).port
}
const report = (ok: boolean, target = 'synthetic-target') =>
  [
    (ok ? '✔ ' : '✖ ') + target + ' (2.5ms)',
    '✔ control (1.2ms)',
    'ℹ tests 2',
    'ℹ pass ' + (ok ? 2 : 1),
    'ℹ fail ' + (ok ? 0 : 1),
    'ℹ skipped 0',
    'ℹ cancelled 0',
    'ℹ duration_ms 16',
    '  test failed 0 passed',
  ].join('\n')
test('Process, suite and targets cannot be overwritten by quoted assertions', () => {
  const r = observation(report(false), 'tool', 1, ['assert'], 'failure', 1)
  assert.deepEqual(r.result, ['negative'])
  assert.equal(r.outcome?.targets, 2)
  assert(!JSON.stringify(r).includes('synthetic-target'))
  assert.deepEqual(observation(report(true), 'tool', 1).result, ['positive'])
  for (const t of [
    report(false).replace('tests 2', 'tests 5'),
    report(false, 'control'),
    report(true).replace('cancelled 0', 'cancelled 1'),
  ])
    assert.deepEqual(observation(t, 'tool', 1).result, ['unknown'])
  assert.deepEqual(observation(report(false), 'tool', 1, ['assert'], undefined, 0).result, ['unknown'])
  assert.deepEqual(observation(report(true), 'tool', 1, ['assert'], 'unknown').result, ['unknown'])
})
test('Multi-intent, contraindication, negation and input boundaries', () => {
  assert.deepEqual(
    intents(query).map((x) => x.problem),
    ['order', 'cache'],
  )
  assert.deepEqual(intents('单跑通过，整组失败，等时等待通过，等时等待失败。如何判断？'), [])
  assert.equal(intents('只有前序组失败，等时等待没有失败。')[0].when, 'onlyGroup')
  assert.equal(intents('单跑通过，等时等待可能失败')[0].when, undefined)
  assert.deepEqual(
    intents('无法控制执行顺序，单跑通过整组失败，如何排查超时').map((x) => x.problem),
    ['slow'],
  )
  assert.deepEqual(
    intents('不用解释套件汇总，我只问具体哪个用例失败').map((x) => x.when),
    ['targetFailed'],
  )
  assert.deepEqual(
    intents('既要核对测试执行数量，又要逐项找出失败目标').map((x) => x.when),
    ['nested', 'targetFailed'],
  )
  assert(!goals.safeParse({ goals: [{ problem: 'tests', raw: 'log' }] }).success)
})
test('HTTP production path preserves the required branch, conditional cache and veto under interference', async (t) => {
  const db = await Catalog.open(root()),
    server = httpServer(db),
    url = await listen(server)
  const l = new Personal(':memory:'),
    s = new Sync(l, url)
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    l.close()
    await db.store.close()
  })
  const from = await publish(db, A),
    to = await publish(db, B),
    c = await publish(db, C)
  const noise = { ...A, branches: [A.branches[0]] }
  await db.store.read(
    `INSERT INTO methods(id,rev,state,topic,card,terms) SELECT gen_random_uuid(),1,'active','order',$1,$2 FROM generate_series(1,100)`,
    [JSON.stringify(noise), methodTerms(noise)],
  )
  const logged: string[] = []
  server.prependListener('request', (req) => req.on('data', (b) => logged.push(String(b))))
  const check = async (input = query) => {
    const r = await s.recall(randomUUID(), input + ' local-input-marker')
    assert.match(r, /等时等待也能复现.*超时/)
    assert.match(r, /分段计时/)
    assert.match(r, /若缓存参与/)
    assert(r.indexOf('分段计时') < r.indexOf('若缓存'))
    assert(Buffer.byteLength(r) <= 600)
  }
  await check()
  assert.equal(await db.relations.discover(), 1)
  await check()
  await check('单条跑 PASS，整套跑 FAIL，空等同样长的时间也挂了。查下 ＴＩＭＥＯＵＴ 和快取')
  assert(!logged.join().includes('local-input-marker'))
  assert.doesNotMatch(logged.join(), /单条跑|整套跑|快取|同样长的时间/)
  const initial = logged.length
  assert.equal(await s.recall(randomUUID(), '本機版本是多少？'), '')
  assert.equal(await s.recall(randomUUID(), '密碼為測試值，請排查緩存'), '')
  assert.equal(logged.length, initial)
  const [candidate] = await db.relations.list()
  await assert.rejects(() => db.relations.decide({ id: candidate.id, revision: 1, action: 'approve' }))
  const v = {
    id: candidate.id,
    revision: 1,
    installation: randomUUID(),
    verdict: 'supports',
    protocol: 'paired-repeat-v1',
  }
  assert.equal((await db.relations.vote(v)).state, 'recorded')
  assert.equal((await db.relations.vote(v)).state, 'duplicate')
  assert(!trial.safeParse({ ...v, log: 'secret' }).success)
  assert.equal((await db.relations.decide({ id: v.id, revision: 1, action: 'approve' })).state, 'active')
  const args = { goals: intents(query) }
  assert.equal((await db.planner.resolve(args)).paths[0].steps[1].via, 'routes_to')
  const second = await db.relations.suggest({
    from: to,
    to: c,
    kind: 'verifies',
    scope: 'age',
    port: 'entry',
  })
  await db.relations.vote({ ...v, id: second.id })
  await db.relations.decide({ id: second.id, revision: 1, action: 'approve' })
  const plan = await db.planner.resolve(args)
  assert.deepEqual(
    plan.paths[0].steps.map((x) => x.item.id),
    [from.id, to.id, c.id],
  )
  assert.equal(plan.paths[0].steps[2].conditional, true)
  assert.equal(plan.paths[1].steps[0].item.id, c.id)
  const call = s.request.bind(s)
  let revoked = false
  s.request = async (path, ...params) => {
    if (path === 'verify' && !revoked) {
      revoked = true
      await db.relations.decide({ id: v.id, revision: 2, action: 'revoke' })
    }
    return call(path, ...params)
  }
  const changed = await s.recall('latest', query)
  assert(revoked)
  assert(!changed.includes(to.id))
  assert(changed.includes(c.id))
  assert((await db.planner.resolve(args)).paths[0].reason === 'revoked')
  s.local.protect('private')
  assert.equal(await s.recall('private', '仅本地 ' + query), '')
  assert.equal((await db.relations.vote({ ...v, revision: 2 })).state, 'stale')
  const bad = await fetch(url + '/v1/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ goals: [{ problem: 'cache', text: 'raw' }] }),
  })
  assert.equal(bad.status, 400)
})
test('Hard dependency closure, stale restores, cycle protection and semantic stale-write barrier', async (t) => {
  let id = ''
  const db = await Catalog.open(root(), undefined, undefined, false, {
    space: 'test',
    encode: async (arr) => {
      await db.govern(id, 'delete', 1)
      return arr.map(() => [1, 0])
    },
  })
  t.after(() => db.store.close())
  const a = await publish(db, A),
    b = await publish(db, B),
    c = await publish(db, C)
  id = a.id
  const hard = async (from: any, to: any) => {
    const r = await db.relations.suggest({ from, to, port: 'entry', kind: 'requires' })
    await db.relations.decide({ id: r.id, revision: 1, action: 'approve' })
  }
  await hard(b, a)
  await hard(c, b)
  await assert.rejects(() => hard(a, c), /cycle/)
  const stamp = await db.bootstrap()
  assert.equal(await db.semantics.index(), 0)
  assert.equal(await db.get(c.id), null)
  assert.equal(await db.get(b.id), null)
  assert.equal(
    (await db.feed(stamp.epoch, stamp.cursor)).changes.filter((x) => x.kind === 'hide' && !x.method).length,
    2,
  )
  await assert.rejects(() => db.restore(c.id, 2, 1))
  await assert.rejects(() => db.govern(b.id, 'keep', 2))
  assert.equal((await db.relations.list()).length, 0)
})

function runTurn(l: Personal, s: string, marker: string, ok: boolean, target = 'synthetic-target') {
  let seq = (l.seq(s) ?? -1) + 1
  const fire = (type: string, data: any) => l.ingest(s, { type, data, seq: seq++ })
  const content = (text: string) => [{ type: 'text', text }]
  fire('user/message', { source: { kind: 'user' }, content: content(marker + ' 核验原测试') })
  fire('tool/call', { turn: 1, step: 0, name: 'shell', callId: 'c', arguments: { command: 'npm test' } })
  fire('tool/result', {
    turn: 1,
    step: 0,
    exitCode: ok ? 0 : 1,
    message: { toolCallId: 'c', content: content(report(ok, target)), isError: !ok },
  })
  fire('turn/end', { reason: { kind: 'completed' } })
}
test('Only fresh marked A/B repeats with local authorization and submission consent become abstract votes', async () => {
  const file = join(root(), 'local.sqlite')
  let l = new Personal(file)
  const ref = { id: randomUUID(), revision: 1 }
  runTurn(l, 's', '', false)
  assert.equal(trialState(l), null)
  authorize(l, ref)
  const run = (ok: boolean, name?: string) => runTurn(l, 's', trialState(l)!.marker, ok, name)
  run(false)
  run(true)
  l.close()
  l = new Personal(file)
  assert.equal(trialState(l)?.count, 2)
  run(false)
  run(true)
  assert.equal(trialState(l)?.verdict, 'supports')
  assert.equal(l.browse().stats.queued, 0)
  consent(l, ref)
  const sync = new Sync(l, 'http://127.0.0.1:1')
  let sends = 0
  sync.request = async (path, data) => {
    assert.equal(path, 'trials')
    const result = trial.parse(data)
    assert.equal(result.id, ref.id)
    assert(!JSON.stringify(data).includes('synthetic-target'))
    sends++
    return { state: 'recorded' }
  }
  await sync.push()
  await sync.push()
  assert.equal(sends, 1)
  authorize(l, ref)
  run(false)
  run(true, 'different')
  assert.equal(trialState(l)?.verdict, 'inconclusive')
  assert.throws(() => consent(l, ref))
  l.set('trial', '')
  authorize(l, ref)
  for (let i = 0; i < 4; i++) run(false)
  assert.equal(trialState(l)?.verdict, 'refutes')
  l.protect('s')
  assert.equal(trialState(l), null)
  assert.throws(() => consent(l, ref))
  l.close()
})
test('Embedding reindex, controlled vocabulary, model nomination and network failure fallback', async (t) => {
  let fail = false
  const logs: string[] = []
  const server = createServer(async (req, res) => {
    let data = ''
    for await (const part of req) data += part
    logs.push(data)
    if (fail) {
      res.writeHead(503)
      res.end()
      return
    }
    res.end(
      JSON.stringify({
        data: JSON.parse(data).input.map((s: string, index: number) => ({
          index,
          embedding: s.includes('顺序') ? [1, 0] : [0, 1],
        })),
      }),
    )
  })
  const endpoint = await listen(server)
  const rootDir = root()
  let db = await Catalog.open(rootDir, undefined, undefined, false, embeddingProvider(endpoint, 'test', 2))
  t.after(async () => {
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  const from = await publish(db, A)
  await publish(db, B)
  assert.equal(await db.semantics.index(), 2)
  const req = { goals: intents(query + ' secret-host-example') }
  assert.equal((await db.planner.resolve(req)).paths[0].steps[0].item.id, from.id)
  assert(!logs.join('\n').includes('secret-host-example'))
  assert((await db.semantics.stats()).indexed === 2)
  await db.store.read("UPDATE methods SET explore_at=now()+interval '1 day' WHERE topic='slow'")
  const ok = await discoverWithModel(db, async (input) => {
    assert.equal(input.source.problem, 'order')
    assert.equal(input.options[0].problem, 'slow')
    return { target: 0, kind: 'routes_to', port: 'waitFails', scope: 'normal' }
  })
  assert(ok)
  assert.equal((await db.relations.list())[0].state, 'proposed')
  assert.equal((await db.planner.resolve(req)).paths[0].steps[1].via, 'contract')
  await db.store.close()
  db = await Catalog.open(
    rootDir,
    undefined,
    undefined,
    false,
    embeddingProvider(endpoint, 'test', 2, undefined, '2'),
  )
  assert.equal((await db.semantics.stats()).indexed, 0)
  fail = true
  assert.equal(await db.semantics.index(), 0)
  assert.equal((await db.planner.resolve(req)).paths[0].steps[0].item.id, from.id)
  assert(db.semantics.failures >= 2)
  fail = false
  assert.equal(await db.semantics.index(), 2)
})
test('Conflicting outputs cannot be ranked away. Reviewed parallel decisions expire', async (t) => {
  const db = await Catalog.open(root())
  t.after(() => db.store.close())
  const from = await publish(db, A)
  const to = await publish(db, { ...A, branches: [{ when: 'waitFails', then: 'shared' }] })
  const ask = async () =>
    (await db.planner.resolve({ goals: [{ problem: 'order', when: 'waitFails' }] })).paths[0]
  assert.equal((await ask()).reason, 'unresolved')
  const edge = await db.relations.suggest({ from, to, port: 'waitFails', kind: 'parallel' })
  await db.relations.vote({
    id: edge.id,
    revision: 1,
    installation: randomUUID(),
    verdict: 'supports',
    protocol: 'paired-repeat-v1',
  })
  await db.relations.decide({ id: edge.id, revision: 1, action: 'approve' })
  assert.equal((await ask()).steps.length, 2)
  await db.store.read("UPDATE method_links SET expires=now()-interval '1 day' WHERE id=$1", [edge.id])
  assert.equal((await ask()).steps.length, 0)
  const deny = await db.relations.suggest({ from, to, port: 'waitFails', kind: 'conflicts' })
  await db.relations.decide({ id: deny.id, revision: 1, action: 'approve' })
  assert.equal((await ask()).reason, 'conflict')
})
test('Operator actions require a separate local session, even with correct headers on the public API', async (t) => {
  const token = randomUUID()
  const server = operatorServer(root(), token)
  const url = await listen(server)
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const headers = { 'Content-Type': 'application/json' }
  const send = (other: object) =>
    fetch(url + '/operator', { method: 'POST', headers: { ...headers, ...other }, body: '{"op":"stats"}' })
  assert.equal((await send({})).status, 403)
  assert.equal((await send({ 'x-synap-operator': token, Origin: 'https://example.invalid' })).status, 403)
  assert(!(await (await fetch(url)).text()).includes(token))
})
