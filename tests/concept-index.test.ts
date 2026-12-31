import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { conceptIndexFixture, declareTerm, observeTerm } from '../evals/concept-index.js'
import { Personal } from '../src/client/local.js'
import { explore, libraryRequest } from '../src/client/explorer.js'
import { personalChecks } from '../src/client/concepts.js'
import { digest } from '../src/client/digest.js'
import { events } from '../evals/implicit-inputs.js'
import { usage } from '../src/shared/usage.js'

const [term, first, second, batch, render] = JSON.parse(
  readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'),
)['concept-index']
const page = (l: Personal, q = term, selected?: string) =>
  explore(l, libraryRequest.parse({ op: 'library', filter: 'concept', q, selected }))
test('concept-index: one name, separate checks and scoped meanings, sources and graphs', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  conceptIndexFixture(l)
  const group = page(l)
  assert.equal(group.total, 1)
  assert.equal(group.items[0].title, term)
  const d = group.detail!
  assert.equal(group.items[0].readings, 5)
  assert.equal(personalChecks(l, term).length, 0)
  assert.equal(d.concept?.total, 5)
  assert.equal(d.concept?.sources, 7)
  assert.equal(d.concept?.meanings, 2)
  assert.equal(d.concept?.uses, 3)
  assert.equal(l.panel().history.discovery?.visible, 3)
  assert.equal(page(l, first).detail?.id, d.id)
  assert.equal(page(l, first).detail?.concept?.sourceCount, 2)
  assert.equal(page(l, '回滚后').detail?.discovery.detail.operation, second)
  assert.equal(page(l, '回滚后').detail?.trust, 'pending')
  assert.deepEqual(
    page(l, batch).detail?.links.map((x) => x.title),
    ['检查点'],
  )
  assert.deepEqual(
    page(l, render).detail?.links.map((x) => x.title),
    ['分镜'],
  )
  assert.equal(page(l, render).detail?.claim?.project, '动画合成')
  for (const variant of d.concept!.variants) {
    const member = page(l, term, variant.id).detail!
    assert.equal(member.id, d.id)
    assert.equal(member.concept?.active, variant.id)
    assert.ok(!member.links.some((x) => x.title === term))
    for (const x of member.links.filter((x) => x.relation === 'names')) {
      const back = explore(l, libraryRequest.parse({ op: 'library', selected: x.id })).detail!.links.find(
        (y) => y.relation === 'names',
      )!
      assert.equal(back.id, variant.id)
    }
  }
  assert.equal(l.get('SELECT count(*) n FROM study_terms').n, 4)
  assert.doesNotMatch(JSON.stringify(group), /synthetic|checkpoint|"five"|"seven"/)
})
test('withdrawing individual sources, scope changes and private sessions never revive an old meaning', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  conceptIndexFixture(l)
  const original = page(l, batch).detail!
  const selected = original.concept!.active
  l.run("UPDATE scope_queue SET state='retired' WHERE s='seven'")
  assert.equal(page(l, term, selected).detail?.concept?.sourceCount, 1)
  l.run("UPDATE sessions SET private=1 WHERE s='five'")
  assert.equal(page(l, term, selected).detail, null)
  assert.equal(page(l, batch).total, 0)
  assert.equal(page(l, render).detail?.id, original.id)
  assert.doesNotMatch(JSON.stringify(page(l)), /批次交接标记/)
  l.run("UPDATE lead_queue SET state='retired' WHERE s IN ('one','two')")
  assert.equal(page(l, first).total, 0)
  assert.equal(page(l).detail?.concept?.sources, 3)
  l.bind('second', { url: 'http://127.0.0.1:1222', transfer: false })
  declareTerm(l, 'other', '新条件', '不同的概念')
  assert.equal(page(l, term, original.id).detail, null)
  assert.equal(page(l).total, 1)
  assert.doesNotMatch(JSON.stringify(page(l)), /渲染|回滚|批处理/)
})
test('name case folding, pagination, contradictory statements and repeated checks do not hide other uses', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  l.bind('first')
  for (let i = 0; i < 13; i++)
    declareTerm(l, 'decl' + i, '相同范围', '不同声明' + i, i % 2 ? 'QuotaHarp' : 'quotaharp')
  declareTerm(l, 'extra', '相同范围', '另一个定义', 'QuotaHarps')
  const hit = page(l, 'quotaharp')
  assert.equal(hit.total, 2)
  const d = page(l, '不同声明').detail!
  assert.equal(d.concept?.total, 13)
  assert.equal(d.concept?.meanings, 13)
  let v = d.concept!
  const keys = new Set<string>()
  while (v) {
    for (const x of v.variants) keys.add(x.id)
    if (!v.next) break
    assert.ok(!keys.has(v.next))
    v = page(l, '不同声明', v.next).detail!.concept!
    assert.ok(v.previous)
  }
  assert.equal(keys.size, 13)
  observeTerm(l, 'alternate', second)
  for (let i = 0; i < 30; i++) observeTerm(l, 'repeat' + i, first)
  assert.equal(page(l).detail?.concept?.total, 2)
  assert.equal(personalChecks(l, term).length, 2)
})
test('unresolved references cannot pick a definition, a counterexample is never a positive hint', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  l.bind('first')
  declareTerm(l, 'a', '同一范围', batch)
  declareTerm(l, 'b', '同一范围', render)
  declareTerm(l, 'c', '同一范围', '与之相连的标记', '同轮检查点', [term])
  assert.deepEqual(page(l, '同轮检查点').detail!.links, [])
  assert.deepEqual(page(l, batch).detail!.links, [])
  l.run("UPDATE scope_queue SET state='retired' WHERE s='b'")
  assert.deepEqual(
    page(l, '同轮检查点').detail!.links.map((x) => x.title),
    [term],
  )
  for (const negative of [true, false]) {
    const s = 'observed' + Number(negative)
    l.study.register(s, 0)
    const detail = { terms: [], condition: '切换后', operation: first, verify: '核对实际值与预期一致' }
    const u = usage.parse({
      role: '批次',
      action: '读取',
      peer: '标记',
      need: 'version',
      offers: 'state',
      check: '比较读回',
      guard: '不能只看更新成功',
      basis: 'intent',
      negative,
      detail,
    })
    l.study.finish(
      s,
      -1,
      2,
      {
        kind: 'hypothesis',
        summary: '',
        evidence: [],
        reason: 'uncertain',
        discoveries: {
          concepts: [{ name: term, local: true, via: 'word', ref: 'K1' }],
          checks: [{ detail: u.detail!, refs: ['K1'], use: 0 }],
          proposed: 1,
          invalid: 0,
        },
        patterns: [{ usage: u, mentions: [], index: 0 }],
      },
      'uncertain',
      false,
      Date.now(),
      {
        input: digest(events('切换后读取批次交接帧，对照两次标记读回。')),
        proof: 'synthetic',
      },
    )
    if (negative) assert.deepEqual(personalChecks(l, term), [])
  }
  const g = page(l, first).detail!.concept!
  assert.equal(g.uses, 2)
  const neg = g.variants.find((v) => v.negative)!
  assert.ok(neg)
  assert.equal(page(l, term, neg.id).detail?.links[0].kind, 'counterexample')
  assert.equal(personalChecks(l, term).length, 1)
})
