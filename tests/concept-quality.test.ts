import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Personal } from '../src/client/local.js'
import { HistoryReader } from '../src/dsh/history.js'
import { digest, decide } from '../src/client/digest.js'
import { events } from '../evals/implicit-inputs.js'
import { explore, libraryRequest } from '../src/client/explorer.js'
import { personalChecks } from '../src/client/concepts.js'
import { claimKey, extractClaims } from '../src/shared/claims.js'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const cases: { id: string; text: string; field?: string }[] = JSON.parse(
  readFileSync(new URL('../evals/concept-cases.json', import.meta.url), 'utf8'),
)
const answer = (refs: string[]) => ({
  kind: 'hypothesis',
  summary: '',
  evidence: [],
  concepts: refs,
  checks: [{ refs, condition: '重试后', operation: '读取状态', verify: '对比两次读回', use: -1 }],
})
const seen = (l: Personal) => explore(l, libraryRequest.parse({ op: 'library', filter: 'concept' }))
test('requests and verb phrases cannot acquire a concept by appending a real check', () => {
  const bad = []
  for (const row of cases.filter((c) => !labels[c.id] && c.id !== 'intent-23')) {
    const d = digest(events(row.text))
    const names = decide(d, answer(d.candidates?.map((c) => c.ref) ?? [])).discoveries?.concepts ?? []
    if (names.length) bad.push([row.id, names.map((x) => x.name)])
  }
  assert.deepEqual(bad, [])
})
test('noun candidates include previously unseen compounds and a question can mention a real concept', () => {
  for (const row of cases.filter((c) => labels[c.id] && !c.field)) {
    const d = digest(events(row.text))
    const expected = labels[row.id][0].toLowerCase()
    const terms = decide(d, answer(d.candidates?.map((c) => c.ref) ?? [])).discoveries?.concepts ?? []
    assert.ok(
      terms.some((t) => t.name.toLowerCase() === expected),
      row.id,
    )
    if (!['lun', 'work_mem'].includes(expected))
      assert.ok(!JSON.stringify(d).toLowerCase().includes(expected))
  }
})
test('an invalid phrase in the same task never erases the actual unfamiliar name', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'qa', version: 4 }
  const input = events('先查「邮件在哪里」，再读取「飞梭标」，重试后核对两次回执。')
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async (d) =>
    answer(d.candidates?.map((k) => k.ref) ?? []),
  )
  h.wake(session.id)
  await h.tick(() => true)
  assert.deepEqual(
    seen(l).items.map((r) => r.title),
    ['飞梭标'],
  )
  assert.doesNotMatch(JSON.stringify(l.leads.pending()), /邮件在哪里|飞梭标/)
  assert.equal(personalChecks(l, '邮件在哪里').length, 0)
  assert.equal(personalChecks(l, '飞梭标').length, 1)
})
test('a model cannot invent a check for a bare lookup of a public parameter', () => {
  for (const text of ['请问 work_mem 在哪里？', 'Where is work_mem?', 'LUN 是什么？']) {
    const d = digest(events(text))
    assert.equal(
      decide(d, answer(d.candidates?.map((c) => c.ref) ?? [])).discoveries?.concepts.length ?? 0,
      0,
    )
  }
})
const invalid = {
  project: '',
  version: '',
  kind: 'definition' as const,
  subject: '邮件在哪里',
  predicate: '表示',
  value: '收件目录',
  condition: '',
  related: [],
}
test('a definition cannot smuggle the entire question in as a name', () => {
  assert.equal(extractClaims('邮件在哪里表示收件目录。', { entries: [{ ...invalid, line: 1 }] }).length, 0)
})
test('historical question labels disappear from navigation, retrieval and outbox while original evidence survives', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'legacy', version: 4 }
  const input = events('重试后检查「飞梭标」，核对两端回执。')
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () =>
    answer(['K1']),
  )
  h.wake(session.id)
  await h.tick(() => true)
  const q = l.get('SELECT * FROM study_terms')
  assert.ok(q)
  l.run(
    'INSERT INTO study_terms VALUES(?,?,?,?,?,?,?,?)',
    q.s,
    q.seq,
    q.proof,
    q.fingerprint,
    '4'.repeat(64),
    invalid.subject,
    JSON.stringify({ ...JSON.parse(q.body), name: invalid.subject }),
    q.created,
  )
  l.run(
    "INSERT INTO scope_queue VALUES(?,?,?,?,?,?,'queued')",
    'legacy',
    q.s,
    l.library,
    claimKey(invalid),
    JSON.stringify(invalid),
    Date.now(),
  )
  assert.deepEqual(
    seen(l).items.map((r) => r.title),
    ['飞梭标'],
  )
  assert.equal(personalChecks(l, invalid.subject).length, 0)
  assert.equal(l.claims.pending().length, 0)
  assert.equal(l.claims.personal({ terms: [invalid.subject], project: '', version: '' }).length, 0)
  assert.equal(l.get('SELECT count(*) n FROM study_terms').n, 2)
  assert.equal(l.get('SELECT count(*) n FROM learning_notes').n, 1)
  assert.equal(l.panel().history.discovery?.visible, 1)
  assert.equal(l.panel().history.discovery?.excluded, 2)
})

import { randomUUID } from 'node:crypto'
import { Catalog } from '../src/server/catalog.js'
import { testDir } from './temp.js'
test('legacy definitions are suspended once and corrections propagate, without deleting independent knowledge', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const item = (claim: typeof invalid) => ({
    request: randomUUID(),
    origin: randomUUID(),
    at: Date.now(),
    claim,
  })
  const bad = item(invalid)
  assert.equal((await db.claims.submit(bad)).status, 'held')
  assert.equal((await db.claims.submit(bad)).status, 'held')
  const good = await db.claims.submit(item({ ...invalid, subject: '雁迹簿' }))
  assert.equal(good.status, 'published')
  const old = await db.claims.submit(item({ ...invalid, subject: '潮音阀' }))
  // Simulate an RC8 record without granting the current submission path a bypass.
  await db.store.write(async (q) => {
    await q('UPDATE knowledge SET subject=$1,body=$2,digest=$3 WHERE id=$4', [
      invalid.subject,
      JSON.stringify(invalid),
      claimKey(invalid),
      old.id,
    ])
  })
  const before = await db.claims.stamp()
  await db.claims.recover(false)
  const first = await db.claims.changes(before.sequence)
  assert.equal(first.changes.length, 1)
  assert.equal(first.changes[0].claim, null)
  assert.equal(first.changes[0].rev, 2)
  assert.equal(first.changes[0].id, old.id)
  await db.claims.recover(false)
  assert.equal((await db.claims.stamp()).sequence, first.sequence)
  assert.equal((await db.claims.submit(item(invalid))).status, 'held')
  assert.equal((await db.claims.lookup({ terms: [invalid.subject] })).items.length, 0)
  assert.equal((await db.claims.lookup({ terms: ['雁迹簿'] })).items.length, 1)
  assert.equal(
    (await db.store.read('select count(*)::int n from knowledge_history where id=$1', [old.id]))[0].n,
    2,
  )
  await assert.rejects(db.claims.govern({ id: old.id, rev: 2, action: 'keep' }), /term/)
})

test('opt-in recovery of a usable term in a legacy question only touches its proven usage', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'correction', version: 4 }
  const input = events('查「邮件在哪里」，再读取「飞梭标」，重试后核对两次回执。')
  const use = {
    role: '核验端',
    action: '读取',
    peer: '接收端',
    need: 'relation',
    offers: 'outcome',
    check: '核对两次回执',
    guard: '不能仅凭发送成功',
    negative: false,
    mentions: ['T1'],
    tool: -1,
  }
  let calls = 0
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () => {
    if (!calls++) return { kind: 'hypothesis', summary: '', evidence: [], uses: [use] }
    return answer(['K1'])
  })
  h.wake(session.id)
  await h.tick(() => true)
  const u = l.get('SELECT * FROM usage_origin')
  assert.ok(u)
  l.run(
    'INSERT INTO study_terms VALUES(?,?,?,?,?,?,?,?)',
    u.s,
    u.upto,
    u.proof,
    u.fingerprint,
    '3'.repeat(64),
    invalid.subject,
    JSON.stringify({ via: 'word', name: invalid.subject, local: true }),
    Date.now(),
  )
  l.run("INSERT INTO study_replay VALUES(?,?,?,1,'done')", u.s, u.upto, u.proof)
  const before = l.leads.pending(),
    cursor = l.study.progress(session.id).cursor
  assert.equal(before.length, 1)
  assert.equal(seen(l).total, 0)
  // Only one usage can be the destination. The hidden term must not turn
  // an ambiguous turn into a uniquely eligible one by filtering its sibling.
  const other = '9'.repeat(64)
  l.run("INSERT INTO learning_notes VALUES(?,?,'hypothesis',?,?)", u.s, other, '另一个独立用法', Date.now())
  l.run('INSERT INTO usage_origin VALUES(?,?,?,?,?)', u.s, other, u.upto, u.proof, u.body)
  assert.equal((await h.previewReplay()).count, 0)
  l.run('DELETE FROM learning_notes WHERE s=? AND fingerprint=?', u.s, other)
  const preview = await h.previewReplay()
  assert.equal(preview.count, 1)
  assert.equal(calls, 1)
  h.queueReplay(preview.ticket!)
  await h.tick(() => true)
  assert.equal(calls, 2)
  assert.equal(l.study.progress(session.id).cursor, cursor)
  assert.deepEqual(l.leads.pending(), before)
  assert.deepEqual(
    seen(l).items.map((x) => x.title),
    ['飞梭标'],
  )
  assert.equal((await h.previewReplay()).count, 0)
  assert.equal(l.panel().history.discovery?.excluded, 1)
  l.protect(session.id)
  assert.equal(l.panel().history.discovery?.excluded, 0)
  assert.equal(l.get('SELECT count(*) n FROM study_terms').n, 0)
})

test('pure lookups cannot acquire made-up control steps through uses, summaries or repair', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'only-location', version: 4 }
  const input = events('请问 work_mem 在哪里？')
  const use = {
    role: '参数',
    action: '设置到',
    peer: '目标环境',
    need: 'identity',
    offers: 'relation',
    check: '核对参数与目标是否对应',
    guard: '还需目标环境核验',
    negative: false,
    mentions: ['T1', 'T2'],
    tool: -1,
  }
  let calls = 0
  const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async () => {
    calls++
    return { kind: 'hypothesis', summary: '', evidence: [], concepts: ['K1'], checks: [], uses: [use] }
  })
  h.wake(session.id)
  await h.tick(() => true)
  assert.equal(l.leads.pending().length, 0)
  assert.equal(l.get('SELECT count(*) n FROM learning_notes').n, 0)
  assert.equal(calls, 1)
  assert.equal(
    decide(digest(input), { kind: 'hypothesis', summary: '读取参数后比较两端结果', evidence: [] }).kind,
    'none',
  )
})

test('a hidden term must not swallow change or stop conditions, nor count as a separate instance', () => {
  const d = digest(events('进入只读状态后观察 ReceiptKite 的写入记录，出现变化时要停止核验。'))
  assert.ok(labels['hold-25'])
  assert.doesNotMatch(JSON.stringify(d), /ReceiptKite/i)
  for (const word of ['进入', '只读', '出现', '变化', '停止', '核验']) assert.ok(d.goal.includes(word))
  const r = decide(d, {
    ...answer(['K1']),
    checks: [
      {
        condition: '进入只读状态后',
        operation: '观察写入记录',
        verify: '记录出现变化时停止核验',
        refs: ['K1'],
        use: -1,
      },
    ],
  })
  assert.equal(r.discoveries?.concepts[0]?.name, labels['hold-25'][0])
  assert.equal(r.discoveries?.checks[0]?.detail.verify, '记录出现变化时停止核验')
})
