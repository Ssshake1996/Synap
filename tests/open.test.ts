import { listenForTest } from '../scripts/test-loopback.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { testDir } from './temp.js'
import { join } from 'node:path'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { reuse } from '../src/client/economy.js'
import { contextArgs } from './context.js'
import { decodeFrame, intents } from '../src/client/frame.js'
import { startCall, decodeResult } from '../src/client/tools.js'
import { operation } from '../src/client/comparison.js'
import { exercise, snapshot, play, paired, independentRead } from '../examples/open.js'
import { symbols, patternSchema, type Pattern } from '../src/shared/learning.js'
import { comparisonMethod, fp, methodSchema, describe } from '../src/shared/method.js'
import { goals } from '../src/shared/plan.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { maintain } from '../src/server/evolve.js'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const snapshotArgs = (scope = 'snapshot', missing: string[] = []) =>
  contextArgs({
    comparisons: [{ role: 'observed', factor: 'arrival', measure: 'revision', scope, change: 'lower' }],
    missing,
  })
const scenario = decodeFrame(snapshotArgs())!
const wait = { role: 'observed', alone: 'pass', afterPredecessor: 'fail', equalWait: 'fail' }
test('Intent and multilingual operation contracts cannot grant execution or fabricate evidence', () => {
  const query = decodeFrame(
    contextArgs({
      testOrder: [wait],
      topics: [
        { role: 'question', problem: 'slow', result: 'none' },
        { role: 'hypothesis', problem: 'cache', result: 'none' },
      ],
    }),
  )!
  assert.deepEqual(
    intents(query).map((g) => g.problem),
    ['order', 'slow', 'cache'],
  )
  assert.equal(decodeFrame(contextArgs({ testOrder: [wait, { ...wait, equalWait: 'pass' }] })), undefined)
  for (const role of ['denied', 'quoted', 'retracted', 'hypothesis', 'question'])
    assert(!intents(decodeFrame(contextArgs({ testOrder: [{ ...wait, role }] }))!)[0]?.when)
  for (const fields of [
    { commands: ['SELECT'] },
    { commands: ['systemctl'] },
    { commands: ['__proto__'] },
    { topics: [{ role: 'observed', problem: 'cache', result: 'mysql' }] },
    { controls: ['fact:-1'] },
    { controls: ['continue:timeout:mismatch'] },
    {
      comparisons: [
        {
          role: 'observed',
          factor: 'arrival',
          measure: 'revision',
          scope: ['delta', 'snapshot'],
          change: 'lower',
        },
      ],
    },
    { ...snapshotArgs(), controls: ['exclude:illegal'] },
  ])
    assert.equal(decodeFrame(contextArgs(fields)), undefined)
  assert.equal(intents(scenario)[0].facets?.scope, 'snapshot')
  assert.deepEqual(
    intents(
      decodeFrame(
        contextArgs({
          comparisons: [
            {
              role: 'question',
              factor: 'repetitions',
              measure: 'count',
              scope: 'transaction',
              change: 'none',
            },
          ],
        }),
      )!,
    )[0].missing,
    [],
  )
  assert.equal(
    intents(
      decodeFrame(
        contextArgs({
          controls: ['exclude:cache'],
          topics: [{ role: 'question', problem: 'cache', result: 'none' }],
        }),
      )!,
    ).length,
    0,
  )
  assert.equal(goals.safeParse({ goals: [{ facets: { operation: 'DROP' } }] }).success, false)
  assert.equal(
    operation('postgresql', { sql: "SELECT pending_restart FROM pg_settings WHERE name = 'work_mem';" }),
    'pgPending',
  )
  assert.equal(operation('sql', { dialect: 'mysql', sql: 'SHOW work_mem' }), undefined)
  assert.equal(operation('postgresql', { sql: 'SELECT pg_reload_conf()' }), 'pgReload')
  assert.equal(operation('pg_query', { sql: 'SHOW work_mem; SELECT pg_reload_conf()' }), undefined)
  assert.equal(operation('pg_query', { sql: "SELECT 'pg_reload_conf()'" }), undefined)
  for (const [cmd, op] of [
    ['nginx -t', 'nginxCheck'],
    ['nginx -s reload', 'nginxReload'],
    ['systemctl status demo', 'unitStatus'],
    ['systemctl restart demo', 'unitRestart'],
  ] as const) {
    const call = startCall(1, { name: 'exec_command', arguments: { cmd } })
    const { o } = decodeResult(call, { message: { content: [], isError: false }, exitCode: 0 }, 2)
    assert.equal(o.trace?.symbol, op)
    assert.equal(o.trace?.target, 'unverified')
    assert.equal(call.operation, ['read', 'check'].includes(symbols[op][2]) ? 'query' : 'mutation')
    assert.equal(operation('exec_command', { cmd: cmd + '; echo ok' }), undefined)
  }
  assert.equal(
    startCall(1, { name: '重载配置', arguments: { 对象编号: 'x' } }).binding?.repair,
    'reloadConfig',
  )
})
test('Cross-project same method, no family required, stable identity and semantic boundaries', async () => {
  const [card] = await exercise()
  assert.deepEqual([card.problem, card.pattern!.factor, card.pattern!.direction], labels['open-snapshot'])
  assert.equal(describe(card).steps.filter((x) => x.includes('读回')).length, 2)
  const variant = (changes: Partial<Pattern>) =>
    methodSchema.parse(comparisonMethod({ ...card.pattern!, ...changes }))
  assert.notEqual(fp(card), fp(variant({ scope: 'delta' })))
  assert.notEqual(fp(card), fp(variant({ direction: 'higher' })))
  assert.equal(fp(card), fp({ ...card, branches: [...card.branches].reverse() }))
  assert.throws(() => variant({ unit: 'ms' }))
  assert.throws(() => variant({ operation: 'nginxReload' }))
  assert(!patternSchema.safeParse({ ...card.pattern, server: 'private' }).success)
  assert(!methodSchema.safeParse({ ...card, steps: ['inspect', 'compare'] }).success)
})
test('Independent paired samples tolerate a restart but reject drift, a single trial, replay, fabricated effects and missing controls', async () => {
  const file = join(testDir(), 'test.sqlite')
  let l = new Personal(file)
  play(l, 'one', 'AB')
  await l.drain(() => {
    throw Error('too early')
  })
  assert.equal(l.panel().stats.pending, 0)
  l.close()
  l = new Personal(file)
  try {
    play(l, 'one', 'AB')
    play(l, 'two', 'ABAB', { name: '另一个读回契约' })
    const bad = [
      { controlled: false },
      { reset: false },
      { independent: false },
      { fixture: 'foreign' },
      { criterion: 'foreign' },
      { unit: 'ms' },
      { target: 'other' },
      { cached: true },
      { sampleId: '' },
      { actual: '2' },
    ]
    for (const [n, change] of bad.entries())
      play(l, 'bad' + n, 'ABAB', {
        change(i, a, r) {
          if (i === 2) Object.assign(r, change)
        },
      })
    play(l, 'reuse', 'ABAB', {
      change(i, a, r) {
        r.sampleId = 'same'
      },
    })
    play(l, 'only once', 'AB')
    play(l, 'unguarded', 'ABAB', { guard: true })
    play(l, 'wrong', 'AABB')
    play(l, 'reverse', 'ABAB', {
      change(i, a, r) {
        if (i === 3) r.actual = 3
      },
    })
    const inputs: string[] = []
    const model = reuse(l, async (input, route, signal) => {
      inputs.push(JSON.stringify(input))
      return paired(input, route, signal)
    })
    await l.drain(model.extract)
    assert.equal(inputs.length, 1)
    assert.doesNotMatch(
      inputs[0],
      /sampleId|local-fixture|read_replica|[a-f0-9]{64}|binding|actual|targetId|synthetic-object/,
    )
    assert.equal(l.get('SELECT count(*) n FROM issues WHERE card IS NOT NULL').n, 2)
    assert.equal(l.panel().stats.personal, 1)
    play(l, 'fabricated')
    await l.drain(async () => ({ pattern: { ...snapshot, direction: 'higher' }, evidence: [0, 1, 2, 3] }))
    assert(!l.get("SELECT 1 FROM issues WHERE s='fabricated' AND card IS NOT NULL"))
  } finally {
    l.close()
  }
})
test('Distinct unregistered business mechanisms share the same primitives and separate proof windows', async () => {
  const l = new Personal(':memory:')
  try {
    play(l, 'multiple', 'ABAB', {
      dimensions: { factor: 'boundary', measure: 'date', scope: 'record', unit: 'day' },
      actual: (arm) => (arm === 'A' ? 100 : 101),
    })
    play(l, 'multiple', 'ABAB', {
      dimensions: { factor: 'repetitions', measure: 'count', scope: 'transaction', unit: 'items' },
      actual: (arm) => (arm === 'A' ? 1 : 2),
    })
    await l.drain(paired)
    const cards = l.rows('SELECT card FROM issues WHERE card IS NOT NULL').map((x) => JSON.parse(x.card))
    assert.equal(cards.length, 2)
    for (const c of cards)
      assert.deepEqual(
        [c.problem, c.pattern.factor, c.pattern.direction],
        labels['open-' + c.pattern.measure],
      )
  } finally {
    l.close()
  }
})
test('Real HTTP and MCP, two libraries of private evidence, one published comparison and scoped counterexample', async (t) => {
  const db = await Catalog.open(testDir()),
    server = httpServer(db)
  await listenForTest(server)
  const base = 'http://127.0.0.1:' + (server.address() as any).port
  const a = new Personal(':memory:'),
    b = new Personal(':memory:'),
    c = new Personal(':memory:')
  const A = new Sync(a, base),
    B = new Sync(b, base),
    C = new Sync(c, base)
  const mcp = new Client({ name: 'synthetic', version: '1' })
  t.after(async () => {
    await mcp.close()
    server.closeAllConnections()
    server.close()
    a.close()
    b.close()
    c.close()
    await db.store.close()
  })
  const requests: string[] = []
  server.prependListener('request', (req) => req.on('data', (b) => requests.push(String(b))))
  play(a, 'A')
  await a.drain(paired)
  await A.run()
  await A.run()
  assert(A.online)
  const [m] = await db.search('open', 5, [], snapshot)
  assert(m)
  assert.equal((await db.search('open', 5, [], { scope: 'delta' })).length, 0)
  const cursor = (await db.bootstrap()).catalogCursor
  assert(cursor > 0)
  const page = await A.request('catalog?after=0')
  assert.equal(page.entries.length, 2)
  assert.equal(page.directory.symbols.pgPending[2], 'read')
  assert.equal((await fetch(base + '/v1/bootstrap')).status, 404)
  await B.run()
  play(b, 'B', 'ABAB', { name: 'read_from_another_project' })
  await b.drain(paired)
  await B.run()
  assert.equal((await db.store.read('SELECT * FROM inbox')).length, 1)
  assert.equal((await db.store.read('SELECT * FROM observations')).length, 2)
  assert.equal((await db.concepts.page(cursor)).entries[0].state, 'corroborated')
  await C.run()
  assert(c.directoryHints().some((line) => line.includes('arrival revision snapshot')))
  assert.match(await C.recall('new', scenario), /可见版本/)
  assert.equal(await C.recall('new2', decodeFrame(snapshotArgs('delta'))!), '')
  assert.equal(await C.recall('new3', decodeFrame(snapshotArgs('none'))!), '')
  assert.equal(await C.recall('serial', decodeFrame(snapshotArgs('snapshot', ['serial']))!), '')
  assert.equal(await C.recall('new4', decodeFrame(snapshotArgs('snapshot', ['observe']))!), '')
  await mcp.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp')))
  const query = async (args: Record<string, unknown>) =>
    (await mcp.callTool({ name: 'knowledge_search', arguments: args })).structuredContent as any
  const observed = await query({ facets: snapshot })
  assert.equal(observed.methods[0].id, m.id)
  const { id, rev } = observed.concepts[0]
  await assert.rejects(() => db.concepts.decide({ id, rev, decision: 'promote' }))
  const promoted = await db.concepts.decide({
    id,
    rev,
    decision: 'promote',
    independent: true,
    distinguishingControl: true,
  })
  assert.equal(promoted.state, 'verified')
  assert.deepEqual((await query({ family: { id, rev } })).methods, [])
  assert.equal((await query({ family: { id, rev: promoted.rev } })).methods[0].id, m.id)
  assert.equal(fp((await db.get(m.id))!.method), fp(m.method))
  assert.equal((await query({ facets: { operation: 'pgPending' } })).operation[2], 'read')
  assert.equal((await query({ facets: { operation: 'nginxReload' } })).operation[2], 'signal')
  assert.doesNotMatch(
    requests.join(''),
    /synthetic-object|local-read|local-fixture|sampleId|read_replica|read_from_another_project/,
  )
  const previous = await db.planner.resolve({ goals: intents(scenario) })
  play(b, 'B', 'ABAB', { name: 'read_from_another_project', guard: true })
  await B.run()
  assert.equal((await db.concepts.find(snapshot)).length, 0)
  assert.equal((await db.store.read('SELECT * FROM reports WHERE open')).length, 1)
  await maintain(db, async ({ signals }) => ({
    action: signals.length ? 'isolate' : 'keep',
    condition: null,
  }))
  assert.equal(await db.get(m.id), null)
  assert.equal(
    await db.planner.current({
      cursor: previous.cursor,
      generation: previous.generation,
      epoch: previous.epoch,
    }),
    false,
  )
  await C.run()
  assert.equal(await C.recall('after', scenario), '')
  const stale = await db.concepts.accept({
    protocol: 'synap.paired/1',
    installation: randomUUID(),
    id: m.id,
    revision: m.revision,
    hash: fp(m.method),
    origin: 'independent',
    verdict: 'supports',
  })
  assert.equal(stale.state, 'stale')
  assert((await db.concepts.page(0)).entries.every((x) => x.state === 'retired' && !x.definition))
  assert.deepEqual(c.directoryHints(), [])
  for (const [n, dimensions] of [
    { factor: 'boundary', measure: 'date', scope: 'record', unit: 'day' },
    { factor: 'repetitions', measure: 'count', scope: 'transaction', unit: 'items' },
  ].entries()) {
    const dim = dimensions as Omit<Pattern, 'direction'>
    const role = dim.measure as 'count' | 'date'
    const emit = (guard: boolean) =>
      play(a, 'exam' + n, 'ABAB', { dimensions: dim, actual: (arm) => independentRead(role, arm, guard) })
    emit(false)
    await a.drain(paired)
    await A.run()
    await A.run()
    await C.run()
    const consumer = decodeFrame(
      contextArgs({
        comparisons: [
          { role: 'question', factor: dim.factor, measure: dim.measure, scope: dim.scope, change: 'none' },
        ],
      }),
    )!
    const hint = await C.recall('cross' + n, consumer)
    assert.match(hint, n ? /副作用次数/ : /业务归属日/)
    emit(true)
    await A.run()
    await maintain(db, async ({ signals }) => ({
      action: signals.length ? 'isolate' : 'keep',
      condition: null,
    }))
    await C.run()
    assert.equal(await C.recall('reviewed' + n, consumer), '')
  }
})
