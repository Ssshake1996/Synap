import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Personal } from '../src/client/local.js'
import { extractClaims, reviewable, reviewClaims, type Claim } from '../src/shared/claims.js'
import { contextArgs } from './context.js'
import { Catalog } from '../src/server/catalog.js'
import { testDir } from './temp.js'

const text = '补一句哈，鹭港 v8 的回灌，咱们已经定了，跨日重跑时单据只留一张，照这个验。'
const claim: Claim = {
  project: '鹭港',
  version: 'v8',
  subject: '回灌',
  kind: 'rule',
  predicate: '单据',
  value: '只留一张',
  condition: '跨日重跑',
  related: [],
}
const input = { entries: [{ ...claim, line: 1 }] }
const assessment = {
  intent: 'declared',
  complete: true,
  subject: claim.subject,
  condition: claim.condition,
  value: claim.value,
  scope: 'conditional',
}
test('unsupported discourse requires a separate grounded reading with qualifiers preserved', () => {
  const gold = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))[
    'talk-casual'
  ]
  assert.deepEqual(extractClaims(text, input), [])
  assert.ok(reviewable(text, input))
  const [c] = reviewClaims(text, input, assessment)
  assert.deepEqual([c.project, c.version, c.subject, c.kind, c.condition, c.predicate, c.value], gold)
  for (const changed of [
    { intent: 'reported' },
    { intent: 'retracted' },
    { complete: false },
    { condition: '' },
    { subject: '其他' },
    { value: '留一张' },
    { scope: 'general' },
  ])
    assert.deepEqual(reviewClaims(text, input, { ...assessment, ...changed }), [])
  assert.deepEqual(reviewClaims(text + '？', input, assessment), [])
  assert.deepEqual(reviewClaims('仅本地 ' + text, input, assessment), [])
  assert.deepEqual(reviewClaims(text.replace('只留一张', '不得只留一张'), input, assessment), [])
  assert.deepEqual(
    reviewClaims(
      text,
      { entries: [{ ...claim, condition: '', line: 1 }] },
      { ...assessment, scope: 'general', condition: '' },
    ),
    [],
  )
})
test('retrieval before learning keeps current source, unfinished, cross-session and stale reviews cannot enqueue', () => {
  const l = new Personal(':memory:')
  const send = (s: string, type: string, data: any) =>
    l.ingest(s, { type, data, seq: (l.seq(s) ?? -1) + 1 } as any)
  const user = (s: string, raw = text) =>
    send(s, 'user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: raw }] })
  const tool = (s: string, name: string, args: any) => send(s, 'tool/call', { name, arguments: args })
  const end = (s: string, kind = 'completed') => send(s, 'turn/end', { reason: { kind } })
  try {
    user('a')
    tool('a', 'synap_learn', input)
    end('a')
    user('b')
    tool('b', 'synap_review', assessment)
    end('b')
    user('a')
    tool('a', 'synap_review', assessment)
    end('a')
    user('c')
    tool('c', 'synap_learn', input)
    tool('c', 'synap_review', assessment)
    end('c', 'cancelled')
    user('d')
    tool('d', 'synap_learn', input)
    l.setAutoExtract(false)
    l.setAutoExtract(true)
    tool('d', 'synap_review', assessment)
    end('d')
    assert.equal(l.claims.pending().length, 0)
    user('active')
    tool('active', 'synap_context', contextArgs())
    assert.equal(l.checkDeclaration('active', input), 'needs_review')
    tool('active', 'synap_learn', input)
    tool('active', 'synap_review', assessment)
    end('active')
    const queue = l.claims.pending()
    assert.equal(queue.length, 1)
    assert.deepEqual(JSON.parse(queue[0].body), claim)
    assert.doesNotMatch(JSON.stringify(queue), /照这个验|补一句|declared/)
  } finally {
    l.close()
  }
})

const proc: Claim = {
  project: '漆河',
  version: 'r4',
  subject: '重放验收',
  kind: 'procedure',
  predicate: '检查方式',
  value: '比对落地份数',
  condition: '切换后',
  related: ['快照核对', '顺序核对'],
}
const post = (db: Catalog, claim: Claim, origin = randomUUID()) =>
  db.claims.submit({ claim, at: Date.now(), request: randomUUID(), origin })
test('a previously unseen project can assemble corroborated steps without any complete source solution', async (t) => {
  const db = await Catalog.open(testDir())
  const local = new Personal(':memory:')
  t.after(async () => {
    local.close()
    await db.store.close()
  })
  const query = { project: '新域', terms: [proc.subject], given: ['切换后'] }
  for (const project of ['甲域', '乙域']) await post(db, { ...proc, project })
  const [a, b] = proc.related.map((subject, i) => ({
    ...proc,
    subject,
    related: [],
    value: ['独立读回切换前快照', '比对到达顺序'][i],
  }))
  for (const project of ['丙域', '丁域']) await post(db, { ...a, project })
  await post(db, { ...b, project: '戊域' })
  assert.deepEqual((await db.claims.lookup(query)).hypotheses, [])
  const end = await post(db, { ...b, project: '己域' })
  const r = await db.claims.lookup(query)
  assert.equal(r.state, 'unknown')
  assert.equal(r.items.length, 0)
  assert.equal(r.hypotheses[0]?.assembled, true)
  assert.deepEqual(new Set(r.hypotheses[0]?.steps?.map((s) => s.subject)), new Set(proc.related))
  assert.doesNotMatch(JSON.stringify(r.hypotheses), /甲域|丁域|r4/)
  assert.deepEqual((await db.claims.lookup({ ...query, given: ['切换前'] })).hypotheses, [])
  const page = await db.claims.changes(0)
  local.claims.apply(page, page.epoch)
  const randomOther = { ...a, subject: '冷启动检查', value: '测量启动耗时' }
  for (const project of ['东域', '西域']) await post(db, { ...randomOther, project })
  const cursor = await db.claims.changes(0)
  const indexed = new Personal(':memory:')
  t.after(() => indexed.close())
  indexed.claims.apply(cursor, cursor.epoch)
  const menu = indexed.claims.shortlist(['重复消息重放验证', '请求幂等性'])
  assert.ok(menu)
  assert.equal(menu.terms[0], proc.subject)
  const fromPrerequisites = indexed.claims.shortlist(['快照验证', '顺序验证'])
  assert.equal(fromPrerequisites?.terms[0], proc.subject)
  assert.ok(fromPrerequisites?.terms.includes('快照核对'))
  const options = await db.claims.lookup(menu)
  assert.equal(options.items.length, 0)
  assert.equal(options.hypotheses[0]?.subject, proc.subject)
  assert.equal(options.hypotheses[0]?.assembled, true)
  assert.ok(!JSON.stringify(menu).includes('请求幂等性'))
  const nominated = local.claims.nominate(['重放验收', '从未共享的短语'])
  assert.ok(nominated?.transferOnly)
  assert.deepEqual(nominated?.terms, ['重放验收'])
  assert.equal(local.claims.nominate(['原始输入']), undefined)
  await db.claims.govern({ action: 'hide', id: end.id, rev: 1 })
  assert.deepEqual((await db.claims.lookup(query)).hypotheses, [])
})
test('circular fragments, a repeated contributor and incompatible premises cannot establish composition', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const call = async () => (await db.claims.lookup({ project: '陌生', terms: [proc.subject] })).hypotheses
  const single = randomUUID()
  for (const project of ['甲', '乙']) await post(db, { ...proc, project, related: ['核查'] })
  const child = { ...proc, subject: '核查', value: '保存对照结果', related: [] }
  for (const project of ['丙', '丁']) await post(db, { ...child, project }, single)
  assert.deepEqual(await call(), [])
  for (const project of ['戊', '己']) await post(db, { ...child, project, condition: '切换前' })
  assert.deepEqual(await call(), [])
  for (const project of ['庚', '辛']) await post(db, { ...child, project, related: [proc.subject] })
  assert.deepEqual(await call(), [])
})
