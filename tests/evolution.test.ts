import { listenForTest } from '../scripts/test-loopback.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { authorize, trialState, consent } from '../src/client/trial.js'
import { Sync } from '../src/client/sync.js'
import { httpServer } from '../src/server/http.js'
import { Personal } from '../src/client/local.js'
import { Catalog } from '../src/server/catalog.js'
import { testDir } from './temp.js'
import { extractClaims, type Claim } from '../src/shared/claims.js'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const proc: Claim = {
  project: '',
  version: '',
  subject: '重投',
  predicate: '检查',
  kind: 'procedure',
  value: '独立读取有效回执',
  condition: '同轮',
  related: [],
}
const rule: Claim = {
  ...proc,
  project: '栖梭',
  version: 'r7',
  subject: '落格',
  predicate: '回执',
  kind: 'rule',
  value: '保留一条',
  condition: '重复扫码',
}
const args = (claim: Claim, extra = {}) => ({ entries: [{ ...claim, line: 1, ...extra }] })
const intro = '栖梭 r7 本轮讨论落格。',
  detail = '重复扫码时回执保留一条。'
const q = { terms: ['重投'], given: ['同轮'] }
const submit = (db: Catalog, c: Claim) =>
  db.claims.submit({ claim: c, request: randomUUID(), origin: randomUUID(), at: Date.now() })
test('No taxonomy dependency, same-line negation, split clause with independent source anchors', () => {
  const text = '重投在同轮时检查方式为独立读取有效回执。'
  const actual = extractClaims(text, args(proc))[0]
  // Real tool callers often fill optional numeric fields with zero or the current line.
  for (const contextLine of [0, 1]) {
    assert.deepEqual(extractClaims(text, args(proc, { contextLine })), [actual])
    assert.deepEqual(extractClaims(detail, args(rule, { contextLine }), intro), [])
  }
  assert.deepEqual(extractClaims(detail, args(rule, { contextLine: 'previous' }), intro), [rule])
  assert.deepEqual(extractClaims(detail, args(rule, { contextLine: 2 }), intro), [])
  assert.deepEqual([actual?.subject, actual?.predicate, actual?.value], labels['free-procedure'])
  const a = extractClaims(intro + '\n' + detail, args(rule, { line: 2, contextLine: 1 }))[0]
  assert.deepEqual([a?.subject, a?.predicate, a?.value], labels['split-rule'])
  assert.deepEqual(extractClaims(intro + '重复扫码时回执不得只保留一条。', args(rule)), [])
  assert.deepEqual(extractClaims(intro + '\n' + detail, args(rule, { line: 2 })), [])
  assert.deepEqual(
    extractClaims(intro + '\n' + detail + '\n仅本地', args(rule, { line: 2, contextLine: 1 })),
    [],
  )
  assert.deepEqual(
    extractClaims(intro + '\n' + detail + '\npassword=demo', args(rule, { line: 2, contextLine: 1 })),
    [],
  )
})
test('DSH object completion, explicit prior-turn reference and opt-out boundary', () => {
  const l = new Personal(':memory:')
  try {
    const turn = (s: string, text: string, claim?: Claim, reason = 'completed') => {
      const send = (type: string, data: unknown) =>
        l.ingest(s, { type, data, seq: (l.seq(s) ?? -1) + 1 } as any)
      send('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
      if (claim)
        send('tool/call', { name: 'synap_learn', arguments: args(claim, { contextLine: 'previous' }) })
      send('turn/end', { reason: { kind: reason } })
    }
    turn('off', intro)
    l.setAutoExtract(false)
    l.setAutoExtract(true)
    turn('off', detail, rule)
    turn('cancel', intro, undefined, 'cancelled')
    turn('cancel', detail, rule)
    turn('other', detail, rule)
    assert.equal(l.claims.pending().length, 0)
    turn('same', intro)
    turn('same', detail, rule)
    assert.equal(l.claims.pending().length, 1)
    assert.ok(!JSON.stringify(l.claims.pending()).includes('本轮讨论'))
  } finally {
    l.close()
  }
})
test('Scope-free lookup, qualified counterexample and revision-bound withdrawal propagate to all depths', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const first = await submit(db, proc)
  await submit(db, { ...proc, condition: '跨轮', value: '按轮次核对' })
  await submit(db, { ...proc, project: '专用', value: '不得借用' })
  const link = (subject: string, value: string) =>
    submit(db, { ...proc, kind: 'definition', subject, value, condition: '', related: [value] })
  await link('甲', '重投')
  await link('乙', '甲')
  await link('丙', '乙')
  const hit = await db.claims.lookup(q)
  assert.deepEqual(
    hit.items.map((x) => x.id),
    [first.id],
  )
  const before = await db.claims.stamp()
  const changed = await submit(db, { ...proc, kind: 'counterexample', value: '回执不再代表终态' })
  assert.equal((await db.claims.lookup(q)).state, 'conflict')
  assert.deepEqual(
    (await db.claims.lookup({ ...q, given: ['跨轮'] })).items.map((x) => x.claim.value),
    ['按轮次核对'],
  )
  assert.equal((await db.claims.lookup({ terms: ['甲'] })).state, 'stale')
  await db.claims.govern({ id: first.id, rev: 1, action: 'hide' })
  const delta = await db.claims.changes(before.sequence)
  assert.ok(delta.changes.filter((x) => !x.claim).length >= 4)
  await db.claims.govern({ id: changed.id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup({ terms: ['甲'] })).items.length, 0)
})
test('Bounded comparison never promotes usage, single-source replay, a failing or obsolete alternative', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const a = await submit(db, proc)
  const b = await submit(db, { ...proc, value: '一次查询回执' })
  assert.equal(await db.claims.explore.run(0), 0)
  assert.equal(await db.claims.explore.run(1), 1)
  assert.equal(await db.claims.explore.run(1), 0)
  const result = await db.claims.lookup(q),
    pair = result.comparison!
  assert.equal(pair.a, a.id)
  assert.equal(pair.b, b.id)
  assert.equal(result.preferred, undefined)
  const answer = {
    id: pair.id,
    revision: pair.revision,
    protocol: 'procedure-repeat-v1',
    installation: randomUUID(),
    times: [1200, 300, 1100, 320],
    checks: [true, true, true, true],
  }
  const vote = (r: unknown) => db.claims.explore.vote(r)
  assert.equal((await vote(answer)).state, 'recorded')
  assert.equal((await vote(answer)).state, 'duplicate')
  assert.equal((await db.claims.lookup(q)).preferred, undefined)
  await vote({ ...answer, installation: randomUUID() })
  assert.equal((await db.claims.lookup(q)).preferred, b.id)
  const uncertain = await db.claims.lookup({ terms: q.terms })
  assert.equal(uncertain.preferred, undefined)
  assert.equal(uncertain.unconfirmed?.length, 2)
  await vote({ ...answer, checks: [true, false, true, false], installation: randomUUID() })
  assert.equal((await db.claims.lookup(q)).preferred, undefined)
  await db.claims.govern({ id: b.id, rev: 1, action: 'hide' })
  assert.equal((await vote({ ...answer, installation: randomUUID() })).state, 'stale')
  assert.equal((await db.claims.lookup(q)).comparison, undefined)
})

test('DSH timed comparison requires one target, a live pair and consent before syncing abstract measurements', async (t) => {
  const db = await Catalog.open(testDir()),
    http = httpServer(db),
    l = new Personal(':memory:')
  await listenForTest(http)
  const sync = new Sync(l, 'http://127.0.0.1:' + (http.address() as any).port)
  t.after(async () => {
    sync.stop()
    l.close()
    http.closeAllConnections()
    http.close()
    await db.store.close()
  })
  await submit(db, proc)
  await submit(db, { ...proc, value: '一次查询回执' })
  await db.claims.explore.run(1)
  l.register('trial')
  await sync.run()
  assert.equal(sync.online, true)
  const query = l.claims.match('重投的检查方式')!
  assert.ok(query && query.project === '')
  const { comparison } = await sync.knowledge('trial', query)
  assert.ok(comparison)
  const getPair = async () => (await sync.request('comparison?id=' + comparison.id)).comparison
  assert.deepEqual(await getPair(), comparison)
  const ref = { id: comparison.id, revision: comparison.revision }
  authorize(l, ref, true)
  let seq = (l.seq('trial') ?? -1) + 1,
    time = Date.now()
  const emit = (type: string, data: any) => l.ingest('trial', { type, data, seq: seq++, time })
  const content = (text: string) => [{ type: 'text', text }]
  function run(ms: number, target = 'synthetic fixture') {
    emit('user/message', { source: { kind: 'user' }, content: content(trialState(l)!.marker) })
    emit('tool/call', { turn: 1, step: 0, name: 'shell', callId: 'c', arguments: { command: 'npm test' } })
    const report = [
      '✔ ' + target + ' (2.5ms)',
      '✔ control (1.2ms)',
      'ℹ tests 2',
      'ℹ pass 2',
      'ℹ fail 0',
      'ℹ skipped 0',
      'ℹ cancelled 0',
      'ℹ duration_ms 16',
    ].join('\n')
    emit('tool/result', {
      turn: 1,
      step: 0,
      exitCode: 0,
      message: { toolCallId: 'c', content: content(report), isError: false },
    })
    time += ms
    emit('turn/end', { reason: { kind: 'completed' } })
  }
  const ms = [1100, 530, 1200, 610]
  for (const elapsed of ms) run(elapsed)
  assert.equal(trialState(l)?.verdict, 'measured')
  assert.deepEqual(trialState(l)?.times, ms)
  await sync.run()
  assert.equal((await db.claims.explore.stats()).trials, 0)
  consent(l, ref)
  const body = l.get("SELECT body FROM outbox WHERE kind='trial'").body
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(), [
    'checks',
    'id',
    'installation',
    'protocol',
    'revision',
    'times',
  ])
  assert.doesNotMatch(body, /synthetic|fixture|control/)
  await sync.run()
  assert.equal((await db.claims.explore.stats()).trials, 1)
  assert.equal((await db.claims.explore.stats()).samples, 1)
  authorize(l, ref, true)
  run(100)
  run(50, 'unrelated')
  assert.equal(trialState(l)?.verdict, 'inconclusive')
  assert.throws(() => consent(l, ref))
  const dispute = await submit(db, { ...proc, kind: 'counterexample', value: '回执失效' })
  assert.equal(await getPair(), null)
  await db.claims.govern({ id: dispute.id, rev: 1, action: 'hide' })
  assert.equal(await getPair(), null)
})
test('Counterexamples take priority over a rising cost, then new alternatives, then bounded blind sampling', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const explore = db.claims.explore
  const slow = await submit(db, { ...proc, subject: '耗时' })
  const origin = randomUUID()
  for (const ms of [100, 105, 110, 220, 220, 210]) {
    const report = { origin, request: randomUUID(), id: slow.id, rev: 1, ms }
    assert.equal((await explore.effort(report)).accepted, true)
    assert.equal((await explore.effort(report)).accepted, false)
  }
  await submit(db, { ...proc, subject: '常规' })
  await submit(db, { ...proc, subject: '另一个' })
  await submit(db, { ...proc, subject: '变化' })
  await submit(db, {
    ...proc,
    subject: '变化',
    kind: 'counterexample',
    condition: '跨轮',
    value: '读取不完整',
  })
  await submit(db, proc)
  await submit(db, { ...proc, value: '双读核验' })
  const seen: string[] = []
  const propose = async (input: { subject: string }) => {
    seen.push(input.subject)
    assert.deepEqual(Object.keys(input).sort(), ['condition', 'predicate', 'subject'])
    return { strategy: '批量核对', disproof: '遗漏终态' }
  }
  assert.equal(await explore.run(1, propose), 1)
  assert.deepEqual(seen, ['变化'])
  assert.equal((await Promise.all([explore.run(2, propose), explore.run(2, propose)])).sort().join(''), '01')
  assert.deepEqual(seen, ['变化', '耗时'])
  assert.equal((await db.claims.lookup({ terms: ['耗时'] })).experiment, undefined)
  assert.equal((await db.claims.lookup({ ...q, terms: ['耗时'] })).experiment?.disproof, '遗漏终态')
  assert.equal(await explore.run(5, propose), 1)
  assert.equal((await db.claims.lookup(q)).comparison?.reason, 'capability')
  assert.equal(await explore.run(5, propose), 1)
  assert.equal(await explore.run(5, propose), 0)
  assert.equal((await explore.stats()).spent, 4)
  assert.equal(seen.length, 3)
})
