import { listenForTest } from '../scripts/test-loopback.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { digest, decide } from '../src/client/digest.js'
import { events, tableEvents } from '../evals/implicit-inputs.js'
import { Personal } from '../src/client/local.js'
import { HistoryReader } from '../src/dsh/history.js'
import { explore, libraryRequest } from '../src/client/explorer.js'
import { readFileSync } from 'node:fs'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const check = { condition: '更新后', operation: '读取原会话参数', verify: '用新会话比较实际值' }
const use = {
  role: '会话',
  action: '读取',
  peer: '参数',
  need: 'version',
  offers: 'state',
  check: '比较两次读回',
  guard: '不能只看更新成功',
  negative: false,
  mentions: [],
  tool: -1,
}
const response = (refs: string[], v: any = use) => ({
  kind: 'hypothesis',
  summary: '',
  evidence: [],
  concepts: refs,
  checks: [{ ...check, refs, use: 0 }],
  uses: [v],
})
const page = (l: Personal, q = '') =>
  explore(l, libraryRequest.parse({ op: 'library', filter: 'concept', q }))
const source = '更新后用 `SHOW work_mem` 读回原会话参数，再用新会话比较实际值。'
test('discovering a symbol must retain the exact parameter but no assignment, paths or raw arguments', () => {
  const a = digest(events(source))
  const b = digest(events(source.replace('work_mem', 'statement_timeout')))
  assert.notDeepEqual(a, b)
  assert.match(JSON.stringify(a), /work_mem/)
  const x = digest(events('`SHOW work_mem`，`SET work_mem=private88`，`curl http://site57/auth`。'))
  assert.doesNotMatch(JSON.stringify(x), /private88|site57|curl|auth/)
})
test('unknown tool fields are masked; row identities cannot be invented or mixed', () => {
  const e = tableEvents(false)
  e[3].data.message.content[0].text = JSON.stringify({
    rows: [
      { lun: 'rna7', host: 'eb4', otherField: 'actual55' },
      { lun: 'xwt3', host: 'pa8', otherField: 'actual66' },
    ],
  })
  const d = digest(e)
  assert.match(JSON.stringify(d), /lun/)
  assert.doesNotMatch(JSON.stringify(d), /otherField|actual55|rna7/)
  const result = decide(
    d,
    response(['K1'], {
      ...use,
      tool: 0,
      mentions: ['T1', 'T2', 'T3', 'T4'],
      pairs: [
        ['T1', 'T4'],
        ['T3', 'T4'],
      ],
    }),
  )
  assert.deepEqual(result.patterns?.[0].pairs, [['T3', 'T4']])
})
test('one invalid pair or unknown reference cannot discard an anchored check', async () => {
  const l = new Personal(':memory:')
  const session = { id: 'public-symbol', version: 4 }
  const input = events(source)
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () =>
    response(['K1', 'K404'], { ...use, pairs: [[1, 2]] }),
  )
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l, 'work_mem').total, 1)
  assert.equal(l.panel().stats.personal, 1)
  assert.match(JSON.stringify(l.leads.pending()), /work_mem/)
  assert.doesNotMatch(JSON.stringify(l.leads.pending()), /K404|T1|K1/)
  assert.equal(l.leads.pending().length, 1)
  l.close()
})
test('a name with a familiar prefix and an ungrounded definition are never evidence', () => {
  const d = digest(events('将 lun1 映射给 host1，逐个核对两端。'))
  assert.equal((decide(d, response(['K1'])) as any).concepts?.length ?? 0, 0)
  assert.ok(labels['symbol-01'])
})
import { personalChecks } from '../src/client/concepts.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { Sync } from '../src/client/sync.js'
import { Methods } from '../src/dsh/service.js'
import { testDir } from './temp.js'
import { projection } from '../src/client/digest.js'
test('discover-01: novel names restored only on the device; check survives an invalid role, protected input and revocation are excluded', async (t) => {
  const l = new Personal(':memory:'),
    session = { id: 'unknown', version: 4 }
  t.after(() => l.close())
  const term = labels['discover-01'][0]
  const input = events(term + '在合批后先复查签收记录，再对' + term + '执行检查，按实际件数核对。')
  let calls = 0
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async (d) => {
    calls++
    assert.ok(!JSON.stringify(d).includes(term))
    return response(['K1'], { ...use, role: 'bad-role7' })
  })
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l, term).total, 1)
  assert.equal(page(l, term).detail?.discovery.local, true)
  assert.ok(!JSON.stringify(l.leads.pending()).includes(term))
  assert.equal(personalChecks(l, term).length, 1)
  const q = l.leads.pending()[0]
  assert.ok(q)
  l.run("UPDATE lead_queue SET state='retired' WHERE request=?", q.request)
  assert.equal(page(l, term).total, 0)
  assert.equal(personalChecks(l, term).length, 0)
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(calls, 1)
  l.protect(session.id)
  assert.equal(l.rows('SELECT * FROM study_terms').length, 0)
})
test('rescan is opt-in, checks proofs twice, preserves budgets, old request, cursor and tombstones', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'older', version: 4 }
  let input = events('将 LUN 的 lun1 映射给 host1，核对两端映射。')
  const fixture = { ...use, mentions: ['T1', 'T2'], pairs: [['T1', 'T2']] }
  let calls = 0
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () => {
    if (++calls === 1) return { kind: 'hypothesis', summary: '', evidence: [], uses: [fixture] }
    return response(['K1'], fixture)
  })
  h.wake(session.id)
  await h.tick(() => true)
  // An RC7 record has source proof but no extraction-version metrics.
  l.run('DELETE FROM study_metrics')
  const before = l.leads.pending()
  assert.equal(before.length, 1)
  assert.equal(page(l).total, 0)
  const cursor = l.study.progress(session.id).cursor
  const first = await h.previewReplay()
  assert.equal(first.count, 1)
  assert.equal(calls, 1)
  l.setAutoExtract(false)
  assert.throws(() => h.queueReplay(first.ticket!))
  assert.equal((await h.previewReplay()).count, 0)
  l.setAutoExtract(true)
  const second = await h.previewReplay()
  h.queueReplay(second.ticket!)
  assert.throws(() => h.queueReplay(second.ticket!))
  await h.tick(() => true)
  assert.equal(calls, 2)
  assert.equal(l.study.remaining(), 58)
  assert.equal(l.study.progress(session.id).cursor, cursor)
  assert.deepEqual(l.leads.pending(), before)
  assert.equal(page(l, 'LUN').total, 1)
  assert.equal((await h.previewReplay()).count, 0)
  input = events('现在目标已经改变')
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 0)
  assert.equal(l.leads.pending().length, 0)
})
test('column-01: reversed mappings, invented definitions, command data and ungrounded symbols are rejected', () => {
  const input = events('将 lun1 映射给 host1，将 lun2 映射给 host2。')
  const d = digest(input)
  const altered = response(['K1'], {
    ...use,
    mentions: ['T1', 'T2', 'T3', 'T4'],
    pairs: [
      ['T2', 'T1'],
      ['T1', 'T4'],
    ],
  })
  const r = decide(d, altered)
  assert.deepEqual(r.patterns?.[0]?.pairs, [])
  assert.equal(r.discoveries?.concepts.length, 0)
  const terms = digest(events('请检查 `SHOW work_mem`，以及主机名：lun2'))
  assert.doesNotMatch(JSON.stringify(terms), /lun2/)
  assert.equal(
    decide(terms, { kind: 'declaration', summary: '', evidence: [], concepts: ['K1'] }).discoveries?.concepts
      .length,
    0,
  )
  assert.equal(
    decide(terms, { ...response(['K1']), checks: [{ refs: ['K1'], ...check, operation: '查询TTL' }] })
      .discoveries?.checks.length,
    0,
  )
  assert.ok(projection(terms))
})
test('concept detail survives HTTP, independent MCP recall, cross-client dedupe and withdrawal', async (t) => {
  const db = await Catalog.open(testDir())
  const server = httpServer(db)
  await listenForTest(server)
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const a = new Personal(':memory:'),
    b = new Personal(':memory:')
  const clients = [new Sync(a, url), new Sync(b, url)]
  t.after(async () => {
    for (const c of clients) await c.finish()
    a.close()
    b.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  for (const [i, l] of [a, b].entries()) {
    await clients[i].run()
    const session = { id: 'check' + i, version: 4 },
      input = events(source)
    const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () =>
      response(['K1']),
    )
    h.wake(session.id)
    await h.tick(() => true)
    if (!i) assert.equal(l.leads.pending(true, false).length, 0)
    if (i) assert.equal(l.leads.pending().length, 0)
    await clients[i].run()
    assert.equal(page(l, 'work_mem').total, 1)
  }
  const mcp = new Methods(url, a.library)
  await mcp.discover()
  const result = await mcp.call('knowledge_scoped', { terms: ['work_mem'], purpose: 'diagnose' })
  assert.equal(result.pending?.length, 1)
  const card = result.pending[0]
  assert.equal(card.status, '待验证')
  assert.equal(card.usage.detail.verify, check.verify)
  assert.equal(b.leads.match('work_mem')[0].id, card.id)
  const operation = '比较新会话参数与默认值'
  for (const [i, l] of [a, b].entries()) {
    await clients[i].run()
    const session = { id: 'alternative' + i, version: 4 }
    const input = events(source + operation + '。')
    const h = new HistoryReader(
      l,
      { readSession: async () => ({ session, events: input }) },
      async () => {
        const next = response(['K1'])
        next.checks[0].operation = operation
        return next
      },
    )
    h.wake(session.id)
    await h.tick(() => true)
    if (i) assert.equal(l.leads.pending().length, 0)
    await clients[i].run()
    await clients[i].run()
    assert.equal(page(l, 'work_mem').total, 1)
    assert.equal(page(l, 'work_mem').detail?.concept?.uses, 2)
  }
  const both = await mcp.call('knowledge_scoped', { terms: ['work_mem'], purpose: 'diagnose' })
  assert.equal(both.pending?.length, 2)
  const other = both.pending.find((x: { id: string }) => x.id !== card.id)
  assert.equal(other.usage.detail.operation, operation)
  await db.claims.govern({ id: card.id, rev: card.rev, action: 'hide' })
  for (const cli of clients) await cli.run()
  for (const l of [a, b]) {
    assert.equal(page(l, 'work_mem').total, 1)
    assert.equal(page(l, 'work_mem').detail?.concept?.uses, 1)
    assert.equal(page(l, 'work_mem').detail?.discovery.detail.operation, operation)
    assert.equal(page(l, check.operation).total, 0)
  }
  await db.claims.govern({ id: other.id, rev: other.rev, action: 'hide' })
  for (const cli of clients) await cli.run()
  for (const l of [a, b]) {
    assert.equal(page(l, 'work_mem').total, 0)
    assert.equal(l.leads.match('work_mem').length, 0)
    assert.equal(personalChecks(l, 'work_mem').length, 0)
  }
})
test('field-03: claims from tool headers stay local, unrelated values and unknown fields never enter the projection or team', async (t) => {
  const l = new Personal(':memory:'),
    session = { id: 'columns', version: 4 }
  t.after(() => l.close())
  const batch = tableEvents(false),
    field = labels['field-03'][0]
  batch[3].data.message.content[0].text = JSON.stringify({
    rows: [{ [field]: 'unique77', target: 'destination44' }],
  })
  let projected = ''
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: batch }) }, async (d) => {
    projected = JSON.stringify(d)
    return response(['K1'], { ...use, need: 'identity', offers: 'relation', mentions: [], tool: 0 })
  })
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l, field).total, 1)
  assert.equal(page(l, field).detail?.discovery.via, 'field')
  assert.ok(l.leads.pending().length)
  for (const value of [field, 'unique77', 'destination44'])
    assert.ok(!(projected + JSON.stringify(l.leads.pending())).includes(value))
})
test('learning an explicit meaning cannot certify an older use; an opaque clue needs a new observation', async (t) => {
  const l = new Personal(':memory:'),
    session = { id: 'growth', version: 4 }
  t.after(() => l.close())
  const input = events('LUN 需要检查吗？')
  const fixture = [
    { kind: 'hypothesis', concepts: ['K1'], summary: '', evidence: [] },
    response(['K1']),
    { kind: 'declaration', concepts: ['K1'], summary: '', evidence: [] },
  ]
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () =>
    fixture.shift(),
  )
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 0)
  assert.equal(l.leads.pending().length, 0)
  assert.equal(l.panel().history.discovery?.clues, 1)
  input.push(...events('重建后独立读取 LUN 的映射状态，比较两次结果。', 3))
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 1)
  assert.equal(l.panel().history.discovery?.clues, 0)
  input.push(...events('LUN 表示 逻辑单元号。', 6))
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 1)
  assert.equal(page(l).detail?.concept?.total, 2)
  assert.equal(page(l, '逻辑单元号').detail?.discovery.meaning, '逻辑单元号')
  assert.equal(l.leads.pending().length, 1)
  assert.equal(l.leads.pending()[0].grade, 'hypothesis')
  assert.equal(l.claims.pending().length, 0)
  input.pop()
  input.pop()
  input.pop()
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 1)
  assert.equal(page(l).detail?.concept?.total, 1)
  assert.equal(page(l, '逻辑单元号').total, 0)
  assert.equal(l.panel().stats.personal, 1)
})
test('after a change of source during analysis no term can be retained or uploaded', async (t) => {
  const l = new Personal(':memory:'),
    session = { id: 'no-late-save', version: 4 }
  t.after(() => l.close())
  let input = events(source)
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () => {
    input = events('已中断操作。')
    return response(['K1'])
  })
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(page(l).total, 0)
  assert.equal(l.leads.pending().length, 0)
  assert.equal(l.study.progress(session.id).state, 'retry')
})
test('two separate operations with a slot in each never establish an instance pair', () => {
  const d = digest(events('读取 item7。重启 host8。'))
  const pattern = decide(d, {
    kind: 'hypothesis',
    summary: '',
    evidence: [],
    uses: [{ ...use, mentions: ['T1', 'T2'], pairs: [['T1', 'T2']] }],
  }).patterns?.[0]
  assert.deepEqual(pattern?.pairs, [])
})
