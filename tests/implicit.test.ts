import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { digest } from '../src/client/digest.js'
import type { Event } from '../src/client/observe.js'
const labels = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const user = (text: string): Event[] => [
  { type: 'user/message', seq: 0, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
]
test('implicit-positions: distinguish repeat patterns and changes relative to the preceding turn, never emit names', () => {
  for (const [a, b, c, d] of [
    ['lun1', 'lun2', 'host1', 'host2'],
    ['luna', 'lunb', 'hosta', 'hostb'],
    ['生产数据盘', '备份数据盘', '一组', '二组'],
    ['R8w', 'Z7e', 'odd29', 'other71'],
  ]) {
    const inputs = [a, b].flatMap((x) =>
      [c, d].flatMap((g) =>
        [a, b].flatMap((y) => [c, d].map((h) => user(`将 ${x} 映射给 ${g}，将 ${y} 映射给 ${h}。`))),
      ),
    )
    const counts = [undefined, inputs[3]].map(
      (p) =>
        new Set(
          inputs.map((e) => {
            const result = JSON.stringify(digest(e, p))
            for (const n of [a, b, c, d]) assert(!result.toLowerCase().includes(n.toLowerCase()))
            return result
          }),
        ).size,
    )
    assert.deepEqual(counts, labels['implicit-positions'])
  }
  // The same short label should not become several slots in a shorter clause.
  const projected = digest(user('将 彩沙球 投放给 蓝雁巢，另一份投放给 灰雁巢。'))
  assert.deepEqual(
    projected.goal.filter((x) => /^T\d+$/.test(x)),
    ['T1', 'T2', 'T3'],
  )
  assert.notDeepEqual(digest(user('检查 RAID5 与 IPv6')), digest(user('检查 RAID6 与 IPv4')))
  assert.notDeepEqual(
    digest(user('lun1 改名为生产数据盘，另建 lun1')),
    digest(user('lun1 改名为生产数据盘，另建 lun2')),
  )
})
test('a field label can end a constraint without disclosing a following value', () => {
  for (const label of ['主机名称', '项目名称', '仓库名称']) {
    const left = digest(user(`确认实际访问方，不能只看${label}。`))
    assert.deepEqual(left.goal.slice(-3), ['不能', '只看', '名称'])
    for (const raw of ['secret31', '蓝海之桥']) {
      const right = digest(user(`检查 ${label}：${raw}。`))
      assert.ok(!JSON.stringify(right).includes(raw))
      assert.ok(!right.goal.some((t) => t.startsWith('T')))
    }
  }
})
import { orderCards, describeUsage, type Usage } from '../src/shared/usage.js'
import { decide, projection } from '../src/client/digest.js'
import { Personal } from '../src/client/local.js'
import { updateObjects, localIdentity, compareObjects } from '../src/client/objects.js'
import { events } from '../evals/implicit-inputs.js'
import { HistoryReader } from '../src/dsh/history.js'
import { testDir } from './temp.js'
import { Catalog } from '../src/server/catalog.js'
import { Sync } from '../src/client/sync.js'
import { httpServer } from '../src/server/http.js'
import { randomUUID } from 'node:crypto'
import { Methods } from '../src/dsh/service.js'
const catalog = (records: unknown[], revision = 1, opts: Record<string, any> = {}) => {
  const scope = { protocol: 'synap.objects/1', namespace: 'fixture-scope', collection: 'fixture-set' }
  const common = { turn: 1, step: 0 }
  const body = { ...scope, revision, complete: true, records, ...opts }
  return digest([
    { seq: 1, type: 'tool/call', data: { ...common, name: 'list_items', arguments: scope, callId: 'c' } },
    {
      seq: 2,
      type: 'tool/result',
      data: {
        ...common,
        message: { toolCallId: 'c', isError: false, content: [{ type: 'text', text: JSON.stringify(body) }] },
      },
    },
  ])
}
test('implicit-trajectory: rename, reuse, dropped rows, generation changes, ambiguous snapshots', () => {
  const l = new Personal(':memory:')
  const row = (uid: string, name: string, generation = 'epoch') => ({ uid, name, generation })
  const first = catalog([row('one', 'lun1'), row('two', 'lun2')])
  assert.doesNotMatch(JSON.stringify(first), /lun1|lun2|fixture|epoch|"one"|"two"/)
  const apply = (d: ReturnType<typeof digest>) => updateObjects(l, projection(d)!.snapshots)
  apply(first)
  const space = projection(first)!.snapshots[0].space
  const at = (name: string, r: number) => localIdentity(l, space, name, r)
  const a = at('lun1', 1)
  assert.ok(a)
  apply(catalog([row('one', 'renamed'), row('two', 'lun2'), row('three', 'lun1')], 2))
  apply(catalog([row('one', 'renamed', 'new'), row('three', 'lun1')], 3))
  apply(first)
  assert.deepEqual(
    [compareObjects(a, at('renamed', 2)), compareObjects(a, at('lun1', 2)), compareObjects(a, at('lun2', 3))],
    labels['implicit-trajectory'],
  )
  assert.notEqual(a, at('renamed', 3))
  assert.equal(at('lun1', 1), a)
  for (const extra of [{ fromCache: true }, { truncated: true }, { complete: false }, { namespace: 'other' }])
    assert.equal(projection(catalog([], 4, extra))?.snapshots.length, 0)
  apply(catalog([row('wrong', 'renamed')], 3))
  assert.equal(at('renamed', 3), undefined)
  l.close()
})
const uses: Usage[] = [
  {
    role: '交付资源',
    action: '分配到',
    peer: '接收组',
    need: 'identity',
    offers: 'relation',
    check: '核对映射双方',
    guard: '不能证明组成员',
    negative: false,
    basis: 'intent',
  },
  {
    role: '接收组',
    action: '包含',
    peer: '访问端',
    need: 'relation',
    offers: 'scope',
    check: '核对实际成员范围',
    guard: '不证明可见性',
    negative: false,
    basis: 'intent',
  },
  {
    role: '访问端',
    action: '读取',
    peer: '交付资源',
    need: 'scope',
    offers: 'outcome',
    check: '比对接收版本',
    guard: '读回应当指向同一目标',
    negative: false,
    basis: 'intent',
  },
]
const answer = (u: Usage, mentions = ['T1', 'T2']) => {
  const { basis, ...data } = u
  return {
    kind: 'hypothesis',
    summary: '',
    evidence: [],
    uses: [{ ...data, tool: -1, mentions, pairs: [['T1', 'T2']] }],
  }
}
function history(l: Personal, id: string, input: Event[], get: () => any) {
  const header = { id, version: 4 }
  return new HistoryReader(
    l,
    { listSessions: async () => [{ header }], readSession: async () => ({ session: header, events: input }) },
    async () => get(),
  )
}
test('missing aliases, untrusted text and fabricated references cannot produce a usage', () => {
  const d = digest(user('将 lun1 映射给 host1'))
  for (const bad of [
    answer(uses[0], ['T1', 'T44']),
    answer({ ...uses[0], role: 'lun1' }),
    answer({ ...uses[0], term: 'lun' }),
    answer({ ...uses[0], need: 'relation' }),
    answer({ ...uses[0], action: '执行命令' }),
  ])
    assert.equal(decide(d, bad).kind, 'none')
  assert.equal(decide(d, { kind: 'method', summary: '检查 lun1 映射', evidence: [] }).kind, 'none')
  const d2 = digest(user('将 月海云 映射给 蓝方格'))
  assert.equal(decide(d2, answer({ ...uses[0], role: '月海云' })).kind, 'none')
  const shape = (groups: string[]) =>
    catalog(groups.map((group, i) => ({ name: 'object' + i, group }))).tools[0].shape
  assert.notDeepEqual(shape(['a', 'a']), shape(['a', 'b']))
})
test('implicit-chain: three member handoff, typed advice, no authorization, correction and transitive withdrawal', async (t) => {
  const db = await Catalog.open(testDir()),
    server = httpServer(db)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const members = uses.map(() => new Personal(':memory:'))
  const clients = members.map((l) => new Sync(l, url))
  t.after(async () => {
    for (const c of clients) await c.finish()
    for (const l of members) l.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  const cases = uses.map((u, i) => events('将 lun' + (i + 1) + ' 映射给 host' + (i + 1)))
  const readers = members.map((l, i) => history(l, 'case', cases[i], () => answer(uses[i])))
  for (const [i, client] of clients.entries()) {
    await readers[i].tick(() => true)
    assert.equal(members[i].leads.pending().length, 1)
    const send = client.request.bind(client)
    client.request = async (p, d, ms, s) => {
      if (p === 'contributions')
        assert.doesNotMatch(JSON.stringify(d), /lun\d|host\d|mentions|proof|fingerprint|case|T\d/)
      return send(p, d, ms, s)
    }
    await client.run()
    assert.equal(members[i].panel().stats.sent, 1)
  }
  const mcp = new Methods(url, members[0].library)
  await mcp.discover()
  const query = { purpose: 'diagnose', terms: ['映射双方'] }
  const hit = await mcp.call('knowledge_scoped', query)
  assert.deepEqual(
    hit.pending.map((x: any) => x.usage.offers),
    labels['implicit-chain'],
  )
  assert.equal(hit.chain.state, 'compare')
  assert.ok(hit.pending.every((x: any) => x.adviceOnly && x.status === '待验证'))
  assert.equal(hit.items.length, 0)
  assert.equal((await db.claims.lookup({ ...query, purpose: 'explain' })).chain, undefined)
  const [a, b, c] = hit.pending
  await clients[0].run()
  const refs = members[0].leads.match('核对映射双方实际成员范围接收版本')
  assert.equal((await clients[0].recallLeads('case', refs)).length, 3)
  assert.equal(await db.claims.leads.run(1), 1)
  assert.ok((await db.claims.leads.status()).relations.length >= 2)
  const make = (u: Usage) => ({ grade: 'hypothesis', usage: u, summary: describeUsage(u) })
  let base = { id: a.id, rev: a.rev }
  for (const d of [b, c]) {
    base = await db.claims.govern({
      id: d.id,
      rev: 1,
      action: 'revise',
      lead: make(d.usage),
      requires: [base],
    })
  }
  const last = { ...uses[0], check: '核对附加验收条件' }
  const fourth = await db.claims.submitLead({
    request: randomUUID(),
    origin: randomUUID(),
    at: Date.now(),
    lead: make(last),
  })
  await db.claims.govern({ id: fourth.id, rev: 1, action: 'revise', lead: make(last), requires: [base] })
  cases[0][1].surfaceOp = { op: 'replace' }
  readers[0].wake('case')
  await readers[0].tick(() => true)
  await clients[0].run()
  assert.deepEqual(await clients[0].recallLeads('case', refs), [])
  assert.equal((await db.store.read("SELECT * FROM knowledge WHERE state='stale'")).length, 3)
  assert.equal((await db.claims.lookup(query)).pending, undefined)
  mcp.close()
})

test('implicit: concurrent replacement, malformed positions and failed inference cannot commit stale roles', async () => {
  const l = new Personal(':memory:')
  const input = events('将 lun1 映射给 host1')
  let step = 0
  const h = history(l, 'replay', input, () => {
    if (++step === 1) throw Error('unavailable')
    if (step === 2) input[1].data.content[0].text = '将 lun9 映射给 host8'
    return answer(uses[0])
  })
  await h.tick(() => true)
  assert.equal(l.study.progress('replay').cursor, -1)
  assert.equal(l.leads.pending().length, 0)
  l.run("UPDATE learning_progress SET retry=0 WHERE s='replay'")
  for (let i = 0; i < 2; i++) {
    h.wake('replay')
    await h.tick(() => true)
    assert.equal(l.leads.pending().length, i)
  }
  assert.equal(l.get('SELECT count(*) n FROM role_mention').n, 2)
  assert.equal(l.study.remaining(), 57)
  l.protect('replay')
  assert.equal(l.leads.pending().length, 0)
  assert.equal(l.get('SELECT count(*) n FROM role_mention').n, 0)
  l.close()
})
test('implicit: comparisons stay within patrol quota, opposition blocks a path, withdrawal clears the experiment', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const send = (usage: Usage) =>
    db.claims.submitLead({
      request: randomUUID(),
      origin: randomUUID(),
      at: Date.now(),
      lead: { grade: 'hypothesis', usage, summary: describeUsage(usage) },
    })
  const first = await send(uses[0])
  const alt = await send({ ...uses[0], check: '独立核验完整对应' })
  const opposite = await send({ ...uses[0], negative: true, guard: '存在例外' })
  assert.ok(first.id && alt.id && opposite.id)
  let calls = 0
  const review = async () => {
    calls++
    return {
      action: 'compare',
      target: 0,
      hypothesis: '结果可能受成员变化影响',
      disproof: '成员固定时仍发生差异',
    }
  }
  assert.equal(await db.claims.leads.run(1, review), 1)
  assert.equal(await db.claims.leads.run(1, review), 0)
  assert.equal(calls, 1)
  const status = await db.claims.leads.status()
  assert.equal(status.comparisons.length, 1)
  assert.ok(status.comparisons[0].requiresLocalAuthorization)
  assert.equal(status.pending, 3)
  const search = await db.claims.lookup({ terms: ['映射双方'] })
  assert.equal(search.chain?.state, 'counterexample')
  assert.equal(search.items.length, 0)
  assert.equal((await db.claims.leads.select([{ id: first.id, rev: 1 }])).length, 0)
  await db.claims.govern({ id: opposite.id, rev: 1, action: 'delete' })
  assert.equal((await db.claims.leads.status()).comparisons.length, 0)
  assert.equal((await send({ ...uses[0], negative: true, guard: '存在例外' })).status, 'held')
  assert.equal((await db.claims.lookup({ terms: ['映射双方'] })).chain, undefined)
})
test('implicit: a new public name depends on its published definition, no invention from a suffix', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const submit = () => ({ request: randomUUID(), origin: randomUUID(), at: Date.now() })
  const use = { ...uses[0], term: '青栓' }
  const proposal = () =>
    db.claims.submitLead({
      ...submit(),
      lead: { grade: 'hypothesis', usage: use, summary: describeUsage(use) },
    })
  assert.equal((await proposal()).status, 'held')
  const def = await db.claims.submit({
    ...submit(),
    claim: {
      kind: 'definition',
      subject: '青栓',
      predicate: '表示',
      value: '交付凭据',
      condition: '',
      related: [],
    },
  })
  assert.equal((await proposal()).status, 'published')
  assert.equal((await db.claims.lookup({ terms: ['映射双方'] })).pending?.[0].usage?.term, '青栓')
  await db.claims.govern({ id: def.id, rev: 1, action: 'hide' })
  assert.equal((await db.claims.lookup({ terms: ['映射双方'] })).pending, undefined)
})
test('implicit: compatible questions are tentative and bounded, independent readbacks cannot change objects', () => {
  const fixtures = uses.map((usage, i) => ({ usage, id: String(i), rev: 1 }))
  const cycle = {
    ...fixtures[0],
    id: 'cycle',
    usage: { ...uses[0], need: 'outcome' as const, offers: 'identity' as const },
  }
  assert.equal(orderCards([...fixtures, cycle]).length, 3)
  assert.equal(orderCards([fixtures[0], fixtures[2]]).length, 1)
  const read = (id?: string) =>
    digest([
      {
        seq: 1,
        type: 'tool/call',
        data: {
          step: 0,
          turn: 1,
          callId: 'x',
          name: 'read_state',
          arguments: { id: 'example1', expected: 'open' },
        },
      },
      {
        seq: 2,
        type: 'tool/result',
        data: {
          step: 0,
          turn: 1,
          message: {
            toolCallId: 'x',
            isError: false,
            content: [{ type: 'text', text: JSON.stringify({ id, actual: 'open' }) }],
          },
        },
      },
    ])
  for (const target of [undefined, 'example1', 'example2']) {
    const d = read(target)
    assert.equal(
      decide(d, { kind: 'verified', evidence: [0], summary: '' }).kind,
      target === 'example1' ? 'verified' : 'none',
    )
  }
})

test('implicit: budgeted correction uses anonymous positions only and never repairs a veto', async () => {
  const l = new Personal(':memory:')
  const input = events('将 lun1 映射给 host1')
  const handled = answer(uses[0])
  let n = 0
  const h = history(l, 'budget', input, () => (++n === 1 ? answer(uses[0], ['T1', 'T44']) : handled))
  await h.tick(() => true)
  assert.equal(n, 2)
  assert.equal(l.leads.pending().length, 1)
  assert.equal(l.study.remaining(), 58)
  assert.equal(JSON.stringify(l.leads.pending()).includes('lun1'), false)
  l.close()
})
test('implicit: unknown roles can change names without disclosing concrete IDs or reusing the original result', async () => {
  const { positions, roleHints } = await import('../src/client/objects.js')
  const l = new Personal(':memory:')
  const row = (uid: string, name: string) => ({ uid, name, generation: 'fixed' })
  const d1 = catalog([row('one', 'lun1'), row('two', 'lun2')])
  const p = projection(d1)!
  // Connect a local mention to the earlier resource, not the future spelling.
  const identity = positions(l, p).refs.get(p.hidden.get('lun1')!)
  assert.ok(identity)
  updateObjects(l, p.snapshots)
  l.register('name')
  const q = l.get('SELECT name FROM alias_interval WHERE id=?', identity)
  l.run(
    "INSERT INTO role_mention VALUES('name',1,1,?,?,?)",
    q.name,
    JSON.stringify([{ role: '独立观察资源' }]),
    identity,
  )
  const d2 = catalog([row('one', 'renamed'), row('three', 'lun1')], 2)
  const p2 = projection(d2)!
  assert.equal(
    positions(l, p2).observations.find((x) => x.slot === p2.hidden.get('lun1'))?.prior,
    'different',
  )
  updateObjects(l, p2.snapshots)
  assert.deepEqual(roleHints(l, 'new', '检查 renamed'), ['独立观察资源'])
  assert.deepEqual(roleHints(l, 'new', '检查 lun1'), [])
  l.close()
})
test('implicit: same spelling and two neighboring unknown types do not imply a proof or authorization', () => {
  const d = digest(user('将 弦缨 映射给 果甬'))
  const t = answer({ ...uses[0], term: '弦缨' })
  assert.equal(decide(d, t).kind, 'none')
  const slot = projection(d)!.hidden.get('弦缨')!
  const allowed = Object.assign(d, { known: [{ slot, term: '弦缨' }] })
  assert.equal(decide(allowed, t).patterns?.[0].usage.basis, 'intent')
  const mixed = answer(uses[0])
  assert.equal(decide(d, { ...mixed, uses: [...mixed.uses, ...mixed.uses] }).patterns?.length, 1)
})

test('implicit: a malformed envelope is retried once with the same screened window, reserved from existing budget', async () => {
  const l = new Personal(':memory:')
  let n = 0
  const h = history(l, 'repair', events('将 lun1 映射给 host1'), () => {
    const proposal = answer(uses[0])
    return ++n === 1 ? { ...proposal, extra: true } : proposal
  })
  await h.tick(() => true)
  assert.equal(n, 2)
  assert.equal(l.leads.pending().length, 1)
  assert.equal(l.study.progress('repair').state, 'done')
  l.close()
})

test('implicit: a good plain summary survives an optional role-only review, no retry of chatter or lists', async () => {
  const l = new Personal(':memory:')
  const s = 'p'
  const session = { id: s, version: 4 }
  const candidate = events('将 lun1 映射给 host1')
  const flags: boolean[] = []
  const h = new HistoryReader(
    l,
    {
      listSessions: async () => [{ header: session }],
      readSession: async () => ({ session, events: candidate }),
    },
    async (input) => {
      flags.push(!!input.retry)
      if (input.retry) throw Error('model unavailable')
      return { kind: 'method', summary: '独立核对资源关系', evidence: [] }
    },
  )
  await h.tick(() => true)
  assert.deepEqual(flags, [false, true])
  assert.equal(l.leads.pending()[0].summary, '独立核对资源关系')
  const all = events('lun1 lun2')
  let n = 0
  await history(l, 'empty', all, () => {
    n++
    return { kind: 'insufficient', summary: '', evidence: [] }
  }).tick(() => true)
  assert.equal(n, 1)
  l.close()
})

test('implicit-gloss: explain a name in either direction, keep alternatives separate and respect corrections', async (t) => {
  const db = await Catalog.open(testDir()),
    server = httpServer(db)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const l = new Personal(':memory:'),
    client = new Sync(l, url)
  t.after(async () => {
    await client.finish()
    l.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  const submit = (value: string, predicate = '表示') =>
    db.claims.submit({
      request: randomUUID(),
      origin: randomUUID(),
      at: Date.now(),
      claim: {
        kind: 'definition',
        project: '演练',
        subject: 'LUN',
        predicate,
        value,
        condition: '',
        related: [value],
      },
    })
  const first = await submit('逻辑单元号')
  const get = (word: string) => db.claims.lookup({ purpose: 'explain', project: '演练', terms: [word] })
  assert.equal((await get('LUN')).explanation?.status, 'single')
  assert.equal((await get('逻辑单元号')).explanation?.entries[0].id, first.id)
  const second = await submit('Logical Unit Number')
  await client.run()
  const mcp = new Methods(url, l.library)
  await mcp.discover()
  const view = await mcp.call('knowledge_scoped', { purpose: 'explain', project: '演练', terms: ['LUN'] })
  assert.equal(view.explanation.status, 'alternatives')
  assert.deepEqual(view.explanation.entries.map((x: any) => x.value).sort(), labels['implicit-gloss'])
  assert.deepEqual(view.items, [])
  assert.deepEqual(l.claims.select('演练 逻辑单元号')?.query.terms, ['lun'])
  assert.deepEqual(l.claims.select('演练 主机看不到 LUN 7')?.query.terms, ['lun'])
  assert.equal(l.claims.select('演练 主机看不到 LUN v7'), undefined)
  assert.equal((await db.claims.lookup({ terms: ['LUN'], purpose: 'explain' })).explanation, undefined)
  assert.equal((await db.claims.lookup({ project: '演练', terms: ['LUN'] })).state, 'conflict')
  await db.claims.govern({ id: second.id, rev: 1, action: 'hide' })
  assert.equal((await get('Logical Unit Number')).explanation, undefined)
  const neg = await submit('逻辑单元号', '不表示')
  assert.equal(neg.status, 'published')
  assert.notEqual(first.id, neg.id)
  assert.equal((await get('LUN')).state, 'conflict')
  assert.equal((await get('逻辑单元号')).explanation, undefined)
  await db.claims.govern({ id: neg.id, rev: 1, action: 'hide' })
  const rule = await db.claims.submit({
    origin: randomUUID(),
    request: randomUUID(),
    at: Date.now(),
    claim: {
      kind: 'rule',
      project: '演练',
      subject: '逻辑单元号',
      predicate: '范围',
      value: '按组',
      condition: '',
      related: [],
    },
  })
  await db.claims.govern({ id: rule.id, rev: 1, action: 'hide' })
  assert.equal((await get('LUN')).explanation?.entries[0].id, first.id)
  await db.claims.govern({ id: first.id, rev: 1, action: 'hide' })
  assert.equal((await get('LUN')).explanation, undefined)
})
