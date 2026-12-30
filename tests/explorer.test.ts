import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Personal } from '../src/client/local.js'
import { explore, libraryRequest } from '../src/client/explorer.js'
import { events } from '../evals/implicit-inputs.js'
import { HistoryReader } from '../src/dsh/history.js'
import { canonicalClaim, claimKey } from '../src/shared/claims.js'
import { fixtures, events as records, offline } from '../examples/replay.js'
const page = (l: Personal, args: object = {}) => explore(l, libraryRequest.parse({ op: 'library', ...args }))
function teach(
  l: Personal,
  s: string,
  subject: string,
  kind = 'definition',
  condition = '',
  value = '逻辑单元号',
  related: string[] = [],
  project = '存储',
) {
  l.register(s)
  const c = canonicalClaim({
    project,
    version: '',
    subject,
    kind,
    predicate: kind === 'definition' ? '表示' : '检查',
    condition,
    value,
    related,
  })
  l.run(
    'INSERT INTO scope_queue(request,s,library,digest,body,at,state) VALUES(?,?,?,?,?,?,?)',
    randomUUID(),
    s,
    l.library,
    claimKey(c),
    JSON.stringify(c),
    Date.now(),
    'queued',
  )
}
test('personal explorer pages all eligible records, literal bilingual search, no cross-library links or private sources', (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  l.bind('first')
  assert.equal(page(l).total, 0)
  for (let n = 0; n < 45; n++) teach(l, 'unshared' + n, '对象' + n)
  teach(l, 'learn', 'LUN')
  teach(l, 'other', '客户端核验', 'procedure', '', '核对实际映射', ['LUN'])
  teach(l, 'different', '异域', 'procedure', '', '另一域检查', ['LUN'], '不同范围')
  teach(l, 'hidden', '不要显示')
  l.run("UPDATE sessions SET private=1 WHERE s='hidden'")
  const r = page(l, { q: 'LuN', filter: 'concept' })
  assert.equal(r.total, 1)
  assert.equal(r.detail?.title, 'LUN')
  assert.equal(r.detail?.claim?.value, '逻辑单元号')
  assert.deepEqual(
    r.detail?.links.map((x) => x.title),
    ['客户端核验'],
  )
  assert.equal(page(l, { q: '%' }).total, 0)
  assert.equal(page(l).total, 48)
  assert.equal(l.panel().stats.personal, 48)
  const last = page(l, { page: 6, filter: 'structured' })
  assert.equal(last.total, 48)
  assert.equal(last.items.length, 6)
  const selected = page(l, { selected: last.detail!.id })
  assert.equal(selected.page, 6)
  assert.equal(selected.detail!.id, last.detail!.id)
  assert.equal(page(l, { page: 999 }).page, Math.ceil(48 / r.size) - 1)
  assert.equal(page(l, { q: '不要显示' }).total, 0)
  assert.doesNotMatch(JSON.stringify(r), /unshared|different|异域|不要显示/)
  l.run("UPDATE scope_queue SET state='retired' WHERE s='other'")
  assert.equal(page(l, { q: 'LUN', filter: 'concept' }).detail?.links.length, 0)
  l.bind('second', { url: 'http://127.0.0.1:1222', transfer: false })
  assert.equal(page(l, { selected: r.detail?.id }).total, 0)
  assert.equal(page(l).detail, null)
  assert.throws(() => libraryRequest.parse({ op: 'library', selected: 'not-an-id' }))
  assert.throws(() => libraryRequest.parse({ op: 'library', page: -1 }))
})
test('local pair labels require a matching unmodified source and an explicit request, never appear in default results or outbox', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'local-only-raw-id', version: 4 }
  const text = '将 lun1 映射给 host1，将 lun2 映射给 host2。独立核对两侧。'
  let input = events(text)
  let reads = 0
  const reader = new HistoryReader(
    l,
    {
      listSessions: async () => [{ header: session }],
      readSession: async () => {
        reads++
        return { session, events: input }
      },
    },
    async () => ({
      kind: 'hypothesis',
      summary: '',
      evidence: [],
      uses: [
        {
          role: '资源',
          action: '映射给',
          peer: '访问组',
          need: 'identity',
          offers: 'relation',
          check: '独立核对两端',
          guard: '还需对应身份',
          negative: false,
          mentions: ['T1', 'T2', 'T3', 'T4'],
          pairs: [
            ['T1', 'T2'],
            ['T3', 'T4'],
          ],
          tool: -1,
        },
      ],
    }),
  )
  await reader.tick(() => true)
  const before = reads
  const r = page(l)
  assert.equal(r.detail?.kind, 'usage')
  assert.equal(r.detail?.pairs.length, 2)
  assert.equal(r.detail?.pairs[0].confirmed, false)
  assert.notEqual(r.detail?.pairs[0].from, r.detail?.pairs[1].from)
  assert.equal(reads, before)
  assert.doesNotMatch(JSON.stringify(r), /lun1|host1|local-only-raw-id/)
  assert.doesNotMatch(JSON.stringify(l.leads.pending()), /lun1|host1/)
  const reveal = () => reader.explorerNames(r.detail!.id)
  assert.deepEqual(await reveal(), [
    { from: 'lun1', to: 'host1' },
    { from: 'lun2', to: 'host2' },
  ])
  input = events('将 lun1 映射给 host2')
  assert.deepEqual(await reveal(), [])
  reader.wake(session.id)
  await reader.tick(() => true)
  assert.equal(page(l).total, 0)
  assert.deepEqual(await reveal(), [])
})
test('plain knowledge remains readable without inventing relations, and a retired pending item is hidden', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'free', version: 4 }
  const input = events('请先读取，再比对最终结果。')
  const h = new HistoryReader(
    l,
    {
      listSessions: async () => [{ header: session }],
      readSession: async () => ({ session, events: input }),
    },
    async () => ({ kind: 'method', summary: '检查时先读取再比对最终结果', evidence: [] }),
  )
  await h.tick(() => true)
  const row = page(l, { filter: 'method' }).detail
  assert.equal(row?.title, '检查时先读取再比对最终结果')
  assert.equal(row?.trust, 'pending')
  assert.equal(page(l, { filter: 'structured' }).total, 0)
  assert.equal(row?.links.length, 0)
  assert.equal(row?.pairs.length, 0)
  l.run("UPDATE lead_queue SET state='retired'")
  assert.equal(page(l).total, 0)
})
test('verified local methods show their actual checks, retired or foreign methods never pad the count', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  for (const e of records(fixtures[0])) l.ingest('example', e)
  await l.drain(offline)
  const method = page(l, { filter: 'method' }).detail
  assert.ok(method?.method?.verify)
  assert.ok(method.method.stop)
  assert.equal(method.trust, 'observed')
  assert.equal(page(l, { q: method.title }).total, 1)
  l.bind('first')
  l.bind('second', { url: 'http://127.0.0.1:1234', transfer: false })
  assert.equal(l.panel().stats.personal, 0)
  assert.equal(page(l).total, 0)
})
test('same role and matching precondition suggest an unverified comparison, counterexamples stay visible', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  for (const [number, role, action, peer, need, offers, negative] of [
    [0, '资源', '映射给', '访问组', 'identity', 'relation', false],
    [1, '访问组', '包含', '接收方', 'relation', 'scope', false],
    [2, '访问组', '包含', '接收方', 'relation', 'scope', true],
    [3, '批次', '下发到', '终端', 'relation', 'scope', false],
  ] as const) {
    const session = { id: 'synthetic' + number, version: 4 }
    const input = events(negative ? '反例，实际将 lun1 映射给 host1 后仍然看不到' : '将 lun1 映射给 host1')
    const reader = new HistoryReader(
      l,
      {
        listSessions: async () => [{ header: session }],
        readSession: async () => ({ session, events: input }),
      },
      async () => ({
        kind: 'hypothesis',
        summary: '',
        evidence: [],
        uses: [
          {
            role,
            action,
            peer,
            need,
            offers,
            check: '核实对应关系',
            guard: '需查验实际结果',
            negative,
            mentions: ['T1', 'T2'],
            tool: -1,
          },
        ],
      }),
    )
    await reader.tick(() => true)
  }
  assert.equal(page(l).total, 4)
  const r = page(l, { q: '包含', filter: 'usage' }).detail!
  assert.equal(r.trust, 'pending')
  assert.deepEqual(
    r.links.map((e) => e.relation),
    ['opposes', 'possible'],
  )
  assert.equal(page(l, { filter: 'counterexample' }).total, 1)
  l.protect('synthetic2')
  assert.deepEqual(
    page(l, { selected: r.id }).detail?.links.map((e) => e.relation),
    ['possible'],
  )
})

test('two actions with the same roles retain separate local pairs, ambiguous older assignments stay hidden', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'two-actions', version: 4 }
  const input = events('将 lun1 映射给 host1，将 lun2 从 host2 解绑。')
  const use = {
    role: '资源',
    peer: '访问组',
    need: 'identity',
    offers: 'relation',
    check: '独立核对两端',
    guard: '还需对应身份',
    negative: false,
    tool: -1,
  }
  const h = new HistoryReader(
    l,
    {
      listSessions: async () => [{ header: session }],
      readSession: async () => ({ session, events: input }),
    },
    async () => ({
      kind: 'hypothesis',
      summary: '',
      evidence: [],
      uses: [
        { ...use, action: '映射给', mentions: ['T1', 'T2'], pairs: [['T1', 'T2']] },
        { ...use, action: '解除关联', mentions: ['T3', 'T4'], pairs: [['T3', 'T4']] },
      ],
    }),
  )
  await h.tick(() => true)
  assert.equal(page(l).total, 2)
  const a = page(l, { q: '映射给' }).detail!,
    b = page(l, { q: '解除关联' }).detail!
  assert.deepEqual(await h.explorerNames(a.id), [{ from: 'lun1', to: 'host1' }])
  assert.deepEqual(await h.explorerNames(b.id), [{ from: 'lun2', to: 'host2' }])
  l.run("UPDATE role_mention SET assignment=json_remove(assignment,'$[0].use')")
  assert.deepEqual(page(l, { selected: a.id }).detail!.pairs, [])
  assert.deepEqual(await h.explorerNames(b.id), [])
})
test('technical term links are local hints, never cross into a scoped definition', async (t) => {
  const l = new Personal(':memory:')
  t.after(() => l.close())
  const session = { id: 'typed', version: 4 }
  const input = events('将 LUN 中的 lun1 映射给 host1，核对关系。')
  const h = new HistoryReader(
    l,
    {
      listSessions: async () => [{ header: session }],
      readSession: async () => ({ session, events: input }),
    },
    async () => ({
      kind: 'hypothesis',
      summary: '',
      evidence: [],
      uses: [
        {
          role: '资源',
          peer: '访问组',
          action: '映射给',
          term: 'lun',
          need: 'identity',
          offers: 'relation',
          check: '核对两侧映射',
          guard: '仍须核实身份',
          negative: false,
          mentions: ['T1', 'T2'],
          tool: -1,
        },
      ],
    }),
  )
  await h.tick(() => true)
  teach(l, 'limited', 'LUN')
  const before = page(l, { q: 'lun', filter: 'usage' }).detail!
  assert.equal(before.title, 'LUN 映射给 访问组')
  assert.deepEqual(before.links, [])
  teach(l, 'global', 'LUN', 'definition', '', '逻辑单元号', [], '')
  const after = page(l, { selected: before.id }).detail!
  assert.equal(after.links.length, 1)
  assert.equal(after.links[0].relation, 'names')
  assert.equal(page(l, { selected: after.links[0].id }).detail?.links[0].id, before.id)
  l.set('private', '1')
  assert.equal(page(l).hidden, true)
  assert.equal(page(l).total, 0)
  assert.deepEqual(await h.explorerNames(after.id), [])
})
