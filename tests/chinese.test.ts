import { intents as transform } from '../src/client/frame.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Personal } from '../src/client/local.js'
import { factPage } from '../src/client/dashboard.js'
import { observation, secret, privateText } from '../src/client/observe.js'
import { continuedObservation, intents, missingConditions } from './frames.js'
import { startCall, decodeResult } from '../src/client/tools.js'
import { layer } from '../src/client/results.js'
import { fp, type Problem } from '../src/shared/method.js'
import { content, offline, events, fixtures, replay } from '../examples/replay.js'

type Query = {
  text: string
  topics?: string[]
  when?: string | null
  exclude?: Problem
  conditional?: boolean
}
const corpus: Query[] = JSON.parse(readFileSync(new URL('../fixtures/chinese.json', import.meta.url), 'utf8'))
for (const q of corpus)
  test('已录制语义帧 · ' + q.text, () => {
    const got = intents(q.text)
    if (q.topics)
      assert.deepEqual(
        got.map((x) => x.problem),
        q.topics,
      )
    if ('when' in q) assert.equal(got[0]?.when ?? null, q.when)
    const excluded = q.exclude
    if (excluded) assert(got.length > 0 && got.every((x) => x.exclude.includes(excluded)))
    if ('conditional' in q) assert.equal(got.find((g) => g.problem === 'cache')?.conditional, q.conditional)
    assert(!JSON.stringify(got).includes(q.text))
  })

test('A denied or inconclusive wait cannot establish a failed wait', () => {
  for (const kind of ['denied', 'retracted', 'quoted', 'hypothesis', 'question'] as const)
    assert.notEqual(
      transform({ goals: [{ problem: 'order', kind, when: 'waitFails' }] })[0]?.when,
      'waitFails',
    )
})
test('Reopen a legacy local fact index without replacing records or the installation', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'synap-index-'))
  const file = join(dir, 'personal.sqlite')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = new Personal(file)
  const id = old.installation
  const value = '本機目錄是緩存測試'
  try {
    old.db.prepare('INSERT INTO facts VALUES (?,?,?,?)').run('sample', 'test-key', value, 42)
    old.db.exec("INSERT INTO fact_fts(rowid,words) VALUES(1,'legacy'); DELETE FROM kv WHERE k='factIndexZh1'")
  } finally {
    old.close()
  }
  for (let i = 0; i < 2; i++) {
    const l = new Personal(file)
    try {
      assert.equal(l.installation, id)
      assert.deepEqual(
        l.browse('缓存').local.map((x) => x.value),
        [value],
      )
      assert.deepEqual(l.browse('legacy').local, [])
      assert.equal(l.db.prepare('SELECT count(*) n FROM fact_fts').get()?.n, 1)
    } finally {
      l.close()
    }
  }
})
test('Chinese tool receipts produce the same controlled method. Collisions, cached reads and changed identities stop extraction', async (t) => {
  const zh = fixtures.find((f) => f.id === 'zh-cache-control')!
  const { cards, inputs } = await replay(zh)
  assert.equal(cards.length, 1)
  assert.equal(fp(cards[0]), fp((await replay(fixtures[0])).cards[0]))
  assert.doesNotMatch(
    JSON.stringify({ cards, inputs }),
    /合成测试对象|对象编号|原判据检查|实际值|[a-f0-9]{64}/,
  )
  for (const [key, value] of Object.entries({
    actual: 1,
    来自缓存: true,
    已截断: true,
    成功: false,
    错误: '读取失败',
    环境: '另一环境',
    对象编号: '合成测试对象-ＺＨ',
    实际值: '１',
  })) {
    const l = new Personal(':memory:')
    t.after(() => l.close())
    const feed = events(zh)
    const record = feed.at(-2)!.data.message.content[0]
    record.text = JSON.stringify({ ...JSON.parse(record.text), [key]: value })
    for (const event of feed) l.ingest('one', event)
    await l.drain(offline)
    assert.equal(l.panel().stats.personal, 0, key)
  }
})

test('Chinese follow-up requires an actual observation and respects vetoes', () => {
  assert.equal(continuedObservation('接着排查，复测确认已超出時限。'), 'timeout')
  assert.equal(continuedObservation('继续，实测触发了 ＴＩＭＥＯＵＴ。'), 'timeout')
  assert.equal(continuedObservation('继续，上一步已驗證回讀不一致。'), 'mismatch')
  for (const kind of ['denied', 'quoted', 'hypothesis', 'question'] as const)
    assert.equal(transform({ goals: [{ problem: 'slow', when: 'timeout', kind }] })[0]?.when, undefined)
  assert.deepEqual(missingConditions('沒辦法獨立回讀'), ['observe'])
})
test('Chinese negative and uncertain statements cannot flip the conclusion', () => {
  for (const q of [
    '复测没有失败',
    '复测没再报错',
    '复测没超时',
    '复测没有异常',
    '复测不再失败',
    '复测並未失敗',
    '复测未发现错误',
    '复测没发现失败',
  ]) {
    const o = observation(q, 'goal', 1)
    assert(!o.result.includes('negative'), q)
  }
  for (const q of ['复测未成功', '测试没过', '复测未通过', '单跑也挂了', '整批跑 FAIL', '没有修复成功']) {
    const o = observation(q, 'goal', 1)
    assert.deepEqual(o.result, ['unconfirmed'], q)
  }
  for (const q of ['复测不一定成功', '据说复测仍然失败', '不能确认已通过', '“复测失败”是文档里的例子'])
    assert.deepEqual(observation(q, 'goal', 1).result, ['unconfirmed'], q)
  assert(secret('密碼為測試值') && secret('ＴＯＫＥＮ＝synthetic'))
  assert(privateText('僅本地'))
})

test('Local facts preserve literal text. Chinese compounds and width variants match without reversing words', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const msgs = [
    '本機版本為Ｎｏｄｅ．ｊｓ ２４，路徑是測試目錄',
    '本机端口为７４３７',
    '本机端口为９，口令为隐藏',
    '本机目录是存缓测试',
    '本机目录是缓存测试',
  ]
  for (const [seq, q] of msgs.entries()) {
    l.ingest('zh', {
      seq: seq * 2,
      type: 'user/message',
      data: { source: { kind: 'user' }, content: content(q) },
    })
    l.ingest('zh', {
      seq: seq * 2 + 1,
      type: 'tool/call',
      data: { name: 'synap_context', arguments: { items: [{ role: 'fact', keys: ['1'] }] } },
    })
  }
  assert.equal(l.browse('node.js').local[0]?.value, msgs[0])
  assert.deepEqual(
    l.browse('缓存').local.map((x) => x.value),
    [msgs[4]],
  )
  assert.equal(factPage(l, '7437', 'network', 0).items[0]?.value, msgs[1])
  assert.equal(factPage(l, '测试目录', 'all', 0).items[0]?.value, msgs[0])
  assert.equal(factPage(l, '隐藏', 'all', 0).total, 0)
})
test('Localised test summaries require complete matching counts, identities and exit code', () => {
  const report = '✔ 测试甲 (1ms)\n✖ 测试乙 (2ms)\nℹ 测试 ２\nℹ 通过 1\nℹ 失败 1\nℹ 跳过 0\nℹ 取消 0'
  assert.equal(layer(report, undefined, 1)?.state, 'failed')
  for (const body of [
    report.replace('测试乙', '测试甲'),
    report.replace('取消 0', ''),
    report + '\nℹ fail 1',
    report.replace('２', '３'),
  ])
    assert.equal(layer(body, undefined, 1)?.state, 'unknown')
  assert.equal(layer(report, undefined, 0)?.state, 'unknown')
  assert.equal(layer('日志里的测试通过'), undefined)
})
test('Chinese test envelopes only accept exact result labels, consistent exit and identical selector', () => {
  const resolve = (label: string, selector: string, text: string, exitCode: number) => {
    const call = startCall(1, { name: 'test', arguments: label + ' ' + selector })
    return decodeResult(call, { exitCode, message: { isError: exitCode !== 0, content: content(text) } }, 2).o
  }
  const a = resolve('单独运行测试', '用例Ａ', '测试通过', 0)
  const b = resolve('合跑测试', '用例Ａ', '测试失败', 1)
  assert.equal(resolve('单独运行测试', '', '测试通过', 0).trace?.target, 'unverified')
  assert.equal(resolve('合跑测试', '   ', 'test failed', 1).trace?.target, 'unverified')
  assert.equal(a.trace?.target, 'passed')
  assert.equal(b.trace?.target, 'failed')
  assert(a.binding?.subject && a.binding.subject === b.binding?.subject)
  assert.notEqual(a.binding.subject, resolve('合跑测试', '用例A', '测试失败', 1).binding?.subject)
  assert.equal(resolve('合跑测试', '用例Ａ', '测试失败', 0).trace?.target, 'unverified')
  assert.equal(resolve('合跑测试', '用例Ａ', '示例：测试通过', 0).trace?.target, 'unverified')
})
