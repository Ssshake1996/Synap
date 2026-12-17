import { attach } from '../src/dsh/host.js'
import { contextArgs } from './context.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { testDir } from './temp.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { extractClaims, type Claim } from '../src/shared/claims.js'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const base: Claim = {
  project: '雾桥',
  version: 'v3',
  subject: '折页',
  predicate: '栅距',
  value: '七格',
  condition: '回切',
  kind: 'rule',
  related: [],
}
const statement = '雾桥 v3 团队规范，折页在回切时的栅距应为七格。'
const args = (c: Claim) => ({ entries: [{ ...c, line: 1 }] })
function teach(l: Personal, s: string, c: Claim = base, source = statement, reason = 'completed') {
  const send = (type: string, data: unknown) => l.ingest(s, { type, data, seq: (l.seq(s) ?? -1) + 1 } as any)
  send('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: source }] })
  send('tool/call', { name: 'synap_learn', arguments: args(c) })
  send('turn/end', { reason })
}
test('An unseen domain needs no registered family, and the model cannot manufacture a value', () => {
  for (const [key, c] of [
    ['scope-unknown', base],
    ['scope-version', { ...base, version: 'v4', value: '九格' }],
  ] as const) {
    const source = statement.replace('v3', c.version).replace('七格', c.value)
    const [x] = extractClaims(source, args(c))
    assert.deepEqual([x.project, x.subject, x.value], labels[key])
  }
  for (const bad of [
    { value: '九格' },
    { project: '未声明' },
    { condition: '刷新' },
    { related: ['不存在'] },
    { version: 'v4' },
  ])
    assert.deepEqual(extractClaims(statement, args({ ...base, ...bad })), [])
  for (const text of ['', 'https://invalid.test/' + statement, '仅本地 ' + statement, 'secret=' + statement])
    assert.deepEqual(extractClaims(text, args(base)), [])
})
test('Completion, opt-out and inherited privacy fence the durable scoped outbox', () => {
  const l = new Personal(':memory:')
  try {
    teach(l, 'interrupted', base, statement, 'cancelled')
    l.protect('old')
    l.register('child', 0, 'old')
    teach(l, 'child')
    l.setAutoExtract(false)
    teach(l, 'disabled')
    l.setAutoExtract(true)
    assert.equal(l.claims.pending().length, 0)
    teach(l, 'active')
    teach(l, 'active')
    assert.equal(l.claims.pending().length, 1)
    l.protect('active')
    assert.equal(l.claims.pending().length, 0)
  } finally {
    l.close()
  }
})
test('Local declarations survive crash, sync once, and never bleed across projects, versions or overrides', async (t) => {
  const root = testDir(),
    file = join(root, 'personal.sqlite')
  let a = new Personal(file)
  teach(a, 'one')
  a.close()
  a = new Personal(file)
  const b = new Personal(':memory:')
  const db = await Catalog.open(join(root, 'server')),
    http = httpServer(db)
  await new Promise<void>((res) => http.listen(0, '127.0.0.1', res))
  const url = 'http://127.0.0.1:' + (http.address() as any).port
  const A = new Sync(a, url),
    B = new Sync(b, url)
  t.after(async () => {
    A.stop()
    B.stop()
    a.close()
    b.close()
    http.closeAllConnections()
    http.close()
    await db.store.close()
  })
  assert.equal(a.claims.pending().length, 1)
  assert.equal(a.panel().stats.sending, 1)
  assert.equal(a.panel('折页').personal.length, 1)
  await A.run()
  await A.run()
  await B.run()
  assert.equal(a.claims.pending().length, 0)
  assert.equal(a.panel().stats.sent, 1)
  assert.equal(b.panel().stats.personal, 0)
  assert.equal(a.claims.personal({ project: '雾桥', version: 'v3', terms: ['折页'] }).length, 1)
  assert.equal(b.claims.match('雾桥 v3 折页的栅距？')?.project, '雾桥')
  assert.equal(b.claims.match('雾桥 v4 折页的栅距？'), undefined)
  assert.equal(b.claims.match('折页的栅距？'), undefined)
  const q = { project: '雾桥', version: 'v3', terms: ['折页'] }
  const hit = await B.knowledge('two', q)
  assert.equal(hit.state, 'match')
  assert.equal(hit.items[0].claim.value, '七格')
  await db.claims.submit({
    request: randomUUID(),
    origin: randomUUID(),
    claim: { ...base, value: '五格' },
    at: Date.now(),
  })
  assert.equal((await B.knowledge('two', q)).state, 'conflict')
  const other = await db.claims.lookup({ ...q, project: '其他' })
  assert.notEqual(other.state, 'match')
})
const send = (db: Catalog, claim: Claim, origin = randomUUID()) =>
  db.claims.submit({ request: randomUUID(), origin, at: Date.now(), claim })
const q = { project: '雾桥', version: 'v3', terms: ['ZX'] }
const alias = (subject: string, value: string): Claim => ({
  ...base,
  subject,
  kind: 'definition',
  predicate: '含义',
  value,
  condition: '',
  related: [value],
})
test('Two hops from three authors, revision pinning, recheck and withdrawal', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  await send(db, alias('ZX', '轮次'))
  const mid = await send(db, alias('轮次', '折页'))
  assert.equal((await db.claims.lookup(q)).state, 'insufficient')
  const end = await send(db, base)
  const call = (terms = q.terms) => db.claims.lookup({ ...q, terms })
  assert.deepEqual(
    (await call()).items.map((x) => x.depth),
    [0, 1, 2],
  )
  assert.equal((await call(['折页', 'ZX'])).state, 'match')
  assert.equal((await call(['折页', '不存在'])).state, 'insufficient')
  await db.claims.govern({ id: end.id, rev: 1, action: 'revise', replacement: { ...base, value: '六格' } })
  assert.equal((await call()).state, 'stale')
  await assert.rejects(db.claims.govern({ id: end.id, rev: 1, action: 'keep' }))
  await db.claims.govern({ id: mid.id, rev: 1, action: 'keep' })
  assert.equal((await call()).state, 'stale')
  const [top] = await db.store.read("SELECT id FROM knowledge WHERE subject='zx'")
  await db.claims.govern({ id: top.id, rev: 1, action: 'keep' })
  assert.equal((await call()).items.at(-1)?.claim.value, '六格')
  await db.claims.govern({ id: mid.id, rev: 2, action: 'hide' })
  assert.equal((await call()).items.length, 0)
  await send(db, alias('CycleA', 'CycleB'))
  await send(db, alias('CycleB', 'CycleA'))
  assert.equal((await call(['CycleA'])).state, 'insufficient')
})
test('Counterexamples suppress conclusions. Cross-project procedures are hypotheses only', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const other = { ...q, project: '另一个', terms: ['折页'] }
  const proc: Claim = { ...base, kind: 'procedure', predicate: '验证', value: '独立重读' }
  const one = randomUUID()
  const first = await send(db, proc, one)
  await send(db, { ...proc, project: '雨港' }, one)
  const suggest = async () => (await db.claims.lookup(other)).hypotheses
  assert.deepEqual(await suggest(), [])
  const second = await send(db, { ...proc, project: '晴湾' })
  assert.equal((await db.claims.lookup(other)).state, 'unknown')
  assert.equal((await suggest())[0]?.status, 'hypothesis')
  assert.doesNotMatch(JSON.stringify(await suggest()), /雾桥|雨港|晴湾/)
  const counter = await send(db, { ...proc, project: '晴湾', kind: 'counterexample', value: '过期' })
  assert.equal((await db.claims.lookup({ ...other, project: '晴湾' })).state, 'conflict')
  assert.deepEqual(await suggest(), [])
  await db.claims.govern({ id: counter.id, rev: 1, action: 'hide' })
  assert.equal((await suggest()).length, 1)
  await db.claims.govern({ id: second.id, rev: 1, action: 'delete' })
  assert.deepEqual(await suggest(), [])
  assert.equal((await send(db, { ...proc, project: '晴湾' })).status, 'held')
  assert.equal((await send(db, proc)).id, first.id)
})
test('A weak vector match stays advisory, and a failed encoder leaves exact retrieval working', async (t) => {
  let fail = false
  const db = await Catalog.open(testDir(), undefined, undefined, false, {
    space: 'sample',
    encode: async (texts) => {
      if (fail) throw Error()
      return texts.map(() => [1, 0])
    },
  })
  t.after(() => db.store.close())
  await send(db, base)
  assert.equal(await db.claims.index(), 1)
  const weak = await db.claims.lookup(q)
  assert.deepEqual(weak.candidates, ['折页'])
  assert.deepEqual(weak.items, [])
  assert.deepEqual((await db.claims.lookup({ ...q, version: 'v4' })).candidates, [])
  fail = true
  assert.equal((await db.claims.lookup({ ...q, terms: ['折页'] })).state, 'match')
  assert.equal((await db.claims.lookup(q)).state, 'unknown')
})
test('DSH registers local learning and the team MCP, and rejects a deleted rule even before refresh', async (t) => {
  const root = testDir(),
    db = await Catalog.open(join(root, 'service')),
    http = httpServer(db)
  await new Promise<void>((res) => http.listen(0, '127.0.0.1', res))
  const hooks: Record<string, Function> = {},
    tools = new Map<string, any>()
  let panel: any, prompt: any
  const close = attach(
    {
      on: (name: string, fn: Function) => {
        hooks[name] = fn
      },
      tools: {
        register: (tool: any) => {
          tools.set(tool.name, tool)
          return () => tools.delete(tool.name)
        },
      },
      systemPrompt: { context: (c: any) => (prompt = c) },
      llm: {},
      connection: {
        fetch: {
          register: (s: any) => {
            panel = s
            return () => {}
          },
        },
      },
    } as any,
    join(root, 'user'),
    'http://127.0.0.1:' + (http.address() as any).port,
  )
  t.after(async () => {
    await close()
    http.closeAllConnections()
    http.close()
    await db.store.close()
  })
  const sync = async () => {
    const res = await panel.fetch(
      new Request('http://localhost/api/synap/local', {
        method: 'POST',
        headers: { 'x-synap-panel': '1' },
        body: JSON.stringify({ op: 'sync' }),
      }),
    )
    assert.equal(res.status, 200)
    assert.equal((await res.json()).online, true)
  }
  const start = async (text: string) => {
    const session = { id: randomUUID(), seq: 0 },
      agent = { session },
      msg = { source: { kind: 'user' }, content: [{ type: 'text', text }] }
    const event = (type: string, data: unknown) =>
      hooks['session/event'](session, { type, data, seq: session.seq++ })
    event('user/message', msg)
    await hooks['agent/pre-step']({ agent, messages: [msg] }, async () => {})
    return { agent, event, signal: AbortSignal.timeout(10000) }
  }
  await sync()
  // The other contributor submits after this client has synchronized.
  const summary = '缓存过期时独立检查回读版本。'
  const lead = await db.claims.submitLead({
    origin: randomUUID(),
    request: randomUUID(),
    lead: { grade: 'method', summary },
    at: Date.now(),
  })
  const fresh = await start('为什么缓存过期时读到旧值？')
  assert.ok(prompt.text(fresh).includes(summary))
  assert.match(prompt.text(fresh), /【待验证】/)
  const screen = await tools.get('mcp__synap__knowledge_search').execute({ terms: ['缓存过期'] }, fresh)
  assert.equal(screen.pending[0].status, '待验证')
  assert.equal(screen.methods.length, 0)
  fresh.event('turn/end', { reason: 'completed' })
  assert.ok(!prompt.text(await start('仅本地，缓存过期怎么办')).includes(summary))
  await db.claims.govern({ id: lead.id, rev: 1, action: 'hide' })
  assert.ok(!prompt.text(await start('缓存过期时读取版本？')).includes(summary))
  const multi = await start('雾桥 v3 讨论折页。\n回切时栅距应为七格。')
  assert.match(prompt.text(multi), /共 2 行/)
  assert.doesNotMatch(prompt.text(multi), /讨论折页|七格/)
  multi.event('turn/end', { reason: 'completed' })
  const user = await start(statement)
  assert.doesNotMatch(prompt.text(user), /共 2 行/)
  assert.match(prompt.text(user), /synap_learn/)
  assert.equal((await tools.get('synap_learn').execute(args(base), user)).state, 'pending_source_check')
  user.event('tool/call', { name: 'synap_learn', arguments: JSON.stringify(args(base)) })
  user.event('turn/end', { reason: 'completed' })
  await sync()
  const query = { ...q, terms: ['折页'] }
  const next = await start('雾桥 v3 折页回切检查')
  const response = await tools.get('synap_context').execute(contextArgs(), next)
  assert.equal(response.knowledge?.items[0]?.claim.value, '七格')
  const nextObs = await start('雾桥 v3 已确认回切，折页的栅距？')
  const scoped = tools.get('synap_context')
  const confirmed = await scoped.execute(
    contextArgs({ observations: [{ role: 'observed', condition: '回切' }] }),
    nextObs,
  )
  assert.equal(confirmed.knowledge?.state, 'match')
  assert.equal(confirmed.knowledge?.unconfirmed, undefined)
  const guessed = await scoped.execute(
    contextArgs({ observations: [{ role: 'hypothesis', condition: '回切' }] }),
    nextObs,
  )
  assert.equal(guessed.knowledge?.unconfirmed?.length, 1)
  const mcp = await tools.get('mcp__synap__knowledge_scoped').execute(query, next)
  assert.equal(mcp?.items?.[0]?.claim?.value, '七格')
  const action: Claim = {
    ...base,
    kind: 'procedure',
    subject: '追溯核对',
    value: '独立读取原始计数',
    predicate: '验证',
  }
  for (const project of ['树叶', '海岛'])
    await db.claims.submit({
      origin: randomUUID(),
      request: randomUUID(),
      at: Date.now(),
      claim: { ...action, project },
    })
  await sync()
  const unknown = await start('换了新系统，怎样确认上一笔没重复？')
  const menu = await scoped.execute(contextArgs({ concepts: ['对照计数'] }), unknown)
  assert.equal(menu.knowledge, undefined)
  assert.deepEqual(menu.methodOptions, ['追溯核对'])
  const proposed = await scoped.execute(contextArgs({ concepts: menu.methodOptions }), unknown)
  assert.equal(proposed.knowledge.hypotheses[0].value, action.value)
  assert.equal(proposed.knowledge.items.length, 0)
  const protectedUser = await start('仅本地，怎么核查记录？')
  const blocked = await scoped.execute(contextArgs({ concepts: menu.methodOptions }), protectedUser)
  assert.equal(blocked.knowledge, undefined)
  const { id, rev } = response.knowledge.items[0]
  await db.claims.govern({ id, rev, action: 'delete' })
  const revoked = await tools.get('synap_context').execute(contextArgs(), next)
  assert.equal(revoked.knowledge.state, 'unknown')
  assert.deepEqual(revoked.knowledge.items, [])
  await sync()
  assert.equal((await tools.get('synap_learn').execute(args(base), user)).state, 'unavailable')
})
test('Scoped deletion journal replays on restore, preserves exponential cooldown and rejects a missing ledger', async () => {
  const root = testDir()
  const db = await Catalog.open(root)
  const claim = await send(db, base)
  const later = await db.claims.govern({ id: claim.id, rev: 1, action: 'delete' })
  assert.equal(later.rev, 2)
  await db.store.write(async (sql) => {
    await sql('DELETE FROM knowledge_deletions')
    await sql('DELETE FROM knowledge_retired')
  })
  await db.store.close()
  const restored = await Catalog.open(root, undefined, undefined, true)
  try {
    assert.equal((await send(restored, base)).status, 'held')
    await restored.store.write(async (sql) => {
      await sql('UPDATE knowledge_retired SET until_ms=$1', [Date.now() - 100])
    })
    const retry = await restored.claims.submit({
      request: randomUUID(),
      origin: randomUUID(),
      claim: base,
      at: Date.now() - 5000,
    })
    assert.equal(retry.status, 'held')
    const fresh = await send(restored, base)
    assert.equal(fresh.status, 'published')
    await restored.claims.govern({ id: fresh.id, rev: 1, action: 'delete' })
    const [row] = await restored.store.read('SELECT * FROM knowledge_retired')
    assert.equal(row.strikes, 2)
    assert.ok(Number(row.until_ms) >= Date.now() + 7100000)
  } finally {
    await restored.store.close()
  }
  const { renameSync } = await import('node:fs')
  const file = join(root, 'governance', 'scoped-deletions.jsonl')
  renameSync(file, file + '.hold')
  await assert.rejects(Catalog.open(root), /missing knowledge deletion archive/)
})
