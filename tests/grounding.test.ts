import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { Personal } from '../src/client/local.js'
import { Catalog } from '../src/server/catalog.js'
import { extractClaims, type Claim } from '../src/shared/claims.js'
import { testDir } from './temp.js'
const receipt: Claim = {
  project: '星堤',
  version: 'r3',
  subject: '归档',
  kind: 'rule',
  predicate: '票据',
  condition: '重复提交',
  value: '保留一份',
  related: [],
}
const text = '星堤 r3 归档重复提交时票据保留一份'
const args = (over: Partial<Claim> = {}) => ({ entries: [{ ...receipt, ...over, line: 1 }] })
const q = { project: '星堤', version: 'r3', terms: ['归档'], given: ['重复提交'] }
const add = (db: Catalog, claim: Claim) =>
  db.claims.submit({ claim, request: randomUUID(), origin: randomUUID(), at: Date.now() })
const proc: Claim = { ...receipt, kind: 'procedure', predicate: '核对方式', value: '独立读回票据' }
test('a syntactically valid call cannot turn a question or disclaimer into a rule', () => {
  for (const x of [
    text + '吗？仅为猜测，未确定规则。',
    text + '？',
    text + '的说法尚未确认。',
    text + '。\n撤回这项建议，尚未定案。',
    '仅为猜测，' + text + '。',
  ])
    assert.deepEqual(extractClaims(x, args()), [], x)
  assert.deepEqual(extractClaims(text + '。', args()), [receipt])
})
test('omitting scope or a qualifier abstains, unconditional rules remain possible', () => {
  for (const change of [{ condition: '' }, { condition: '提交' }, { version: '' }, { project: '' }])
    assert.deepEqual(extractClaims(text, args(change)), [])
  assert.deepEqual(extractClaims(text.replace('重复提交', '夜间重复提交'), args()), [])
  assert.deepEqual(extractClaims('星堤 r3 归档票据保留一份。', args({ condition: '' })), [
    { ...receipt, condition: '' },
  ])
  const rule = {
    ...receipt,
    project: 'Kestrel',
    subject: 'Replay',
    predicate: 'proofs',
    value: 'requires two proofs',
    condition: 'during failover',
  }
  const en = 'Kestrel r3 mandates that Replay requires two proofs during failover.'
  assert.deepEqual(extractClaims(en, args(rule)), [rule])
  assert.deepEqual(extractClaims(en, args({ ...rule, condition: '' })), [])
  assert.deepEqual(extractClaims(en + ' Not confirmed.', args(rule)), [])
})
test('overlapping property names stop direct and downstream rules, unrelated fields survive', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  await add(db, receipt)
  await add(db, { ...receipt, predicate: '颜色', value: '蓝色' })
  await add(db, { ...receipt, predicate: '票据要求', value: '两份', condition: '初次提交' })
  assert.equal((await db.claims.lookup(q)).state, 'match')
  await add(db, { ...proc, subject: '复查', related: [receipt.subject] })
  const ref = { ...q, terms: ['复查'] }
  assert.equal((await db.claims.lookup(ref)).state, 'match')
  const other = await add(db, { ...receipt, predicate: '票据要求', value: '保留两份' })
  assert.equal((await db.claims.lookup(q)).state, 'conflict')
  assert.equal((await db.claims.lookup(ref)).state, 'stale')
  await db.claims.govern({ id: other.id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup(q)).state, 'match')
  assert.equal((await db.claims.lookup(ref)).state, 'stale')
})
test('active recall transfers only grounded observations, never the unknown project name', async (t) => {
  const db = await Catalog.open(testDir()),
    l = new Personal(':memory:')
  t.after(async () => {
    l.close()
    await db.store.close()
  })
  await add(db, receipt)
  for (const project of ['栖梭', '落雨']) await add(db, { ...proc, project })
  const page = await db.claims.changes(0)
  l.claims.apply(page, page.epoch)
  const question = '星堤 r3 已确认重复提交，归档的票据几份？'
  const match = (role: string, condition = '重复提交') => l.claims.match(question, [{ role, condition }])
  assert.deepEqual(match('observed')?.given, ['重复提交'])
  for (const role of ['denied', 'hypothesis', 'quoted', 'retracted', 'question'])
    assert.equal(match(role)?.given, undefined)
  assert.equal(match('observed', '夜间')?.given, undefined)
  assert.equal(
    l.claims.match(question, [
      { role: 'observed', condition: '重复提交' },
      { role: 'denied', condition: '重复提交' },
    ])?.given,
    undefined,
  )
  const cross = l.claims.match('雁峰 v5 归档怎么检查？')
  assert.ok(cross?.transferOnly)
  assert.equal(JSON.stringify(cross).includes('雁峰'), false)
  const result = await db.claims.lookup(cross)
  assert.equal(result.items.length, 0)
  assert.equal(result.hypotheses.length, 1)
  assert.equal(l.claims.match('仅本地，雁峰 v5 归档怎么检查？'), undefined)
})
test('shared chains require independent complete evidence and disappear after withdrawal', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const deps = []
  for (const project of ['青屿', '羽山']) {
    deps.push(await add(db, { ...proc, project, subject: '比对', value: '核对回执数' }))
    await add(db, { ...proc, project, related: ['比对'] })
  }
  const task = { ...q, project: '雁峰' }
  const r = await db.claims.lookup(task)
  assert.equal(r.state, 'unknown')
  assert.equal(r.items.length, 0)
  assert.equal(r.hypotheses[0]?.steps?.[0].subject, '比对')
  assert.equal((await db.claims.lookup({ ...task, given: ['初次提交'] })).hypotheses.length, 0)
  await db.claims.govern({ id: deps[1].id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup(task)).hypotheses.length, 0)
})

test('semantic patrol binds revisions, shares a budget, invalidates dependent revisions and never publishes', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  await add(db, receipt)
  const second = await add(db, { ...receipt, predicate: '凭单数量', value: '保留两份' })
  await add(db, { ...proc, subject: '复查', related: ['归档'] })
  const stamp = await db.claims.stamp()
  const before = await db.claims.lookup({ ...q, terms: ['复查'] })
  assert.equal(before.state, 'match')
  let calls = 0
  const audit = async (input: unknown) => {
    calls++
    assert.doesNotMatch(JSON.stringify(input), /星堤|r3|revision|origin/)
    return { verdict: 'conflict' }
  }
  assert.equal(await db.claims.patrol.run(0, audit), 0)
  const costs = await Promise.all([db.claims.patrol.run(1, audit), db.claims.patrol.run(1, audit)])
  assert.equal(costs[0] + costs[1], 1)
  assert.equal(calls, 1)
  assert.ok((await db.claims.stamp()).sequence > stamp.sequence)
  assert.equal((await db.claims.lookup(q)).state, 'conflict')
  assert.equal((await db.claims.lookup({ ...q, terms: ['复查'] })).state, 'stale')
  assert.equal((await db.claims.patrol.flags()).length, 1)
  await db.claims.govern({ id: second.id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup(q)).state, 'match')
  assert.equal((await db.claims.patrol.flags()).length, 0)
})
test('late or malformed model decisions do not change a corrected claim and still consume budget', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  await add(db, receipt)
  const second = await add(db, { ...receipt, predicate: '凭单数量', value: '三份' })
  await db.claims.patrol.run(2, async () => {
    await db.claims.govern({
      id: second.id,
      rev: 1,
      action: 'revise',
      replacement: { ...receipt, predicate: '凭单数量', value: '一份' },
    })
    return { verdict: 'conflict' }
  })
  assert.equal(await db.claims.patrol.run(2, async () => ({ verdict: 'conflict', action: 'delete' })), 1)
  assert.equal(await db.claims.patrol.run(2, async () => ({ verdict: 'conflict' })), 0)
  assert.equal((await db.claims.lookup(q)).state, 'match')
  assert.equal((await db.claims.patrol.flags()).length, 0)
})

test('the same explicit assignment cannot become two conflicting rules when the copula moves', () => {
  const sentence = '羽棱 v2 审签在分批时页数要求为三页。'
  const rule = {
    ...receipt,
    project: '羽棱',
    version: 'v2',
    subject: '审签',
    predicate: '页数要求',
    value: '三页',
    condition: '分批',
  }
  for (const [predicate, value] of [
    ['页数要求', '为三页'],
    ['页数', '要求为三页'],
    ['页数要求', '三页'],
    ['页数', '三页'],
  ]) {
    assert.deepEqual(extractClaims(sentence, args({ ...rule, predicate, value })), [rule])
  }
  assert.equal(extractClaims(sentence.replace('要求为', '不得为'), args(rule)).length, 0)
  assert.equal(extractClaims(sentence.replace('要求为', '要求为至少'), args(rule)).length, 0)
})

test('a new local alias can lead to a testable shared procedure, never borrow an acceptance rule', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  for (const project of ['青屿', '余山']) await add(db, { ...proc, project })
  const alias = await add(db, {
    ...receipt,
    subject: 'C8',
    kind: 'definition',
    predicate: '指向',
    condition: '',
    value: proc.subject,
    related: [proc.subject],
  })
  const query = { ...q, terms: ['C8'] }
  const result = await db.claims.lookup(query)
  assert.equal(result.state, 'insufficient')
  assert.equal(result.items.length, 0)
  assert.deepEqual(result.definition, { id: alias.id, rev: 1, subject: 'C8', value: proc.subject })
  assert.equal(result.hypotheses[0]?.value, proc.value)
  assert.equal((await db.claims.lookup({ ...query, given: ['初次提交'] })).hypotheses.length, 0)
  assert.equal((await db.claims.lookup({ ...query, transferOnly: true })).definition, undefined)
  await db.claims.govern({ id: alias.id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup(query)).definition, undefined)
  assert.equal((await db.claims.lookup(query)).hypotheses.length, 0)
})
test('DSH can correct an incomplete proposal during the turn without storing the rejected one', () => {
  const l = new Personal(':memory:')
  try {
    const s = 'revise'
    const send = (type: string, data: unknown) =>
      l.ingest(s, { type, data, seq: (l.seq(s) ?? -1) + 1 } as any)
    send('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
    const bad = args({ condition: '' })
    assert.equal(l.checkDeclaration(s, bad), 'incomplete_source')
    send('tool/call', { name: 'synap_learn', arguments: bad })
    assert.equal(l.checkDeclaration(s, args()), 'pending_source_check')
    send('tool/call', { name: 'synap_learn', arguments: args() })
    send('turn/end', { reason: { kind: 'completed' } })
    assert.equal(l.claims.pending().length, 1)
    assert.equal(JSON.parse(l.claims.pending()[0].body).condition, '重复提交')
    assert.equal(l.checkDeclaration(s, args()), 'unavailable')
  } finally {
    l.close()
  }
})

test('an unsure patrol abstains without asserting a contradiction, and a revision ends the hold', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  await add(db, receipt)
  const other = await add(db, { ...receipt, predicate: '回单份数', value: '一式两份' })
  await db.claims.patrol.run(2, async () => ({ verdict: 'uncertain' }))
  const uncertain = await db.claims.lookup(q)
  assert.equal(uncertain.state, 'insufficient')
  assert.equal(uncertain.items.length, 0)
  const state = await db.claims.patrol.status()
  assert.equal(state.reviewed24h, 1)
  assert.equal(state.flags[0]?.result, 'uncertain')
  await db.claims.govern({
    id: other.id,
    rev: 1,
    action: 'revise',
    replacement: { ...receipt, predicate: '回单份数' },
  })
  assert.equal((await db.claims.lookup(q)).state, 'match')
})

test('a nested assignment preserves the right hand side, negation, and a quantity bound', () => {
  const r = { ...receipt, predicate: '票据', value: '至少一份' }
  const statement = '星堤 r3 归档在重复提交时要求 票据为 至少一份。'
  for (const value of ['至少一份', '票据为 至少一份', '要求 票据为 至少一份']) {
    assert.deepEqual(extractClaims(statement, args({ value })), [r])
  }
  assert.deepEqual(extractClaims(statement, args({ value: '一份' })), [])
  assert.deepEqual(
    extractClaims(statement.replace('要求', '不要求'), args({ value: '不要求 票据为 至少一份' })),
    [],
  )
  assert.deepEqual(
    extractClaims(statement.replace('要求', '不要求'), args({ value: '要求 票据为 至少一份' })),
    [],
  )
})

test('an unrelated indexed condition cannot filter the current proof, while a two-hop condition can', async (t) => {
  const db = await Catalog.open(testDir()),
    l = new Personal(':memory:')
  t.after(async () => {
    l.close()
    await db.store.close()
  })
  await add(db, receipt)
  await add(db, { ...receipt, subject: '备份', condition: '断网' })
  for (const [subject, value] of [
    ['ZX', '验收项'],
    ['验收项', '归档'],
  ]) {
    await add(db, {
      ...receipt,
      subject,
      value,
      kind: 'definition',
      predicate: '指向',
      condition: '',
      related: [value],
    })
  }
  const page = await db.claims.changes(0)
  l.claims.apply(page, page.epoch)
  const source = '星堤 r3 ZX 已观察到断网和重复提交'
  const mental = ['断网', '重复提交'].map((condition) => ({ role: 'observed', condition }))
  assert.deepEqual(l.claims.match(source, mental)?.given, ['重复提交'])
})
