import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID, createHash, generateKeyPairSync, sign } from 'node:crypto'
import { events, fixtures, offline, content, replay } from '../examples/replay.js'
import { Personal } from '../src/client/local.js'
import { reuse } from '../src/client/economy.js'
import { Sync } from '../src/client/sync.js'
import { diagnostic } from '../src/client/diagnosis.js'
import { observation, validated, type Input } from '../src/client/observe.js'
import { Bundles, newer } from '../src/dsh/update.js'
import { internal, serviceRoot } from '../src/dsh/service.js'
import { Connection } from '../src/dsh/connection.js'
import { httpServer } from '../src/server/http.js'
import { Catalog } from '../src/server/catalog.js'
import { intents, frame } from './frames.js'
import { type Method, methodSchema } from '../src/shared/method.js'
import { type Event } from '../src/client/observe.js'

const temp = () => mkdtempSync(join(tmpdir(), 'synap-release-'))
const graph = JSON.parse(readFileSync(new URL('../fixtures/diagnosis.json', import.meta.url), 'utf8'))
const q = JSON.parse(
  readFileSync(new URL('../fixtures/continuations.json', import.meta.url), 'utf8'),
) as Record<string, string[]>
function feed(l: Personal, s: string, list: Event[] = events(fixtures[0])) {
  for (const e of list)
    l.ingest(s, { ...e, seq: (l.seq(s) ?? -1) + 1 }, { provider: 'fixture', model: 'one' })
}
async function backend() {
  const db = await Catalog.open(temp()),
    server = httpServer(db)
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  async function add(method: Method) {
    const requestId = randomUUID()
    assert.equal((await db.submit({ requestId, method }, randomUUID())).state, 'published')
    return { id: (await db.status([], [requestId])).receipts[0].target, revision: 1 }
  }
  return {
    db,
    url,
    server,
    add,
    async close() {
      server.closeAllConnections()
      server.close()
      await db.store.close()
    },
  }
}
test('Only one normalized intranet endpoint, including proxy prefixes', () => {
  for (const suffix of ['', '/', '/v2', '/mcp/', '/updates/'])
    assert.equal(serviceRoot('https://TEAM.intra/team' + suffix), 'https://team.intra/team')
  for (const bad of [
    'http://team',
    'https://team?k=v',
    'https://team#secret',
    'https://secret@team',
    'https://team/../token',
    'https://team\\wrong',
  ])
    assert.throws(() => serviceRoot(bad))
  for (const ip of ['10.4.0.2', '192.168.8.2', '172.31.1.1', '127.0.0.1', '::1', 'fd00::1'])
    assert(internal(ip))
  for (const ip of ['8.8.8.8', '172.32.0.1', '169.254.169.254', '0.0.0.0', '::']) assert(!internal(ip))
})
test('24 equal windows share one model call, retry/quarantine, independent evidence, different route', async () => {
  const l = new Personal(':memory:')
  try {
    for (let i = 0; i < 24; i++) feed(l, 'session' + i)
    const cache = reuse(l, offline)
    await l.drain(cache.extract, undefined, () => true, 32)
    const stats = l.panel().stats
    assert.equal(stats.counts.modelCalls, 1)
    assert.equal(stats.counts.reused, 23)
    assert.equal(stats.sending, 1)
    assert.equal(l.get('SELECT count(*) n FROM issues WHERE card IS NOT NULL').n, 24)
    feed(l, 'fresh')
    l.run("UPDATE issues SET route=? WHERE s='fresh'", JSON.stringify({ provider: 'fixture', model: 'two' }))
    await l.drain(cache.extract)
    assert.equal(l.panel().stats.counts.modelCalls, 2)
    feed(l, 'bad')
    await l.drain(async () => null)
    l.run('UPDATE issues SET retry=0')
    await l.drain(async () => null)
    assert.equal(l.panel().stats.counts.invalidOutput, 1)
    assert.equal(l.panel().stats.pending, 0)
    feed(l, 'outage')
    for (let i = 0; i < 3; i++) {
      l.run('UPDATE issues SET retry=0')
      await l.drain(async () => {
        throw Error('offline')
      })
    }
    assert.equal(l.panel().stats.pending, 1)
  } finally {
    l.close()
  }
})
test('Contract IDs, aliases and long neutral gaps are allowed. Cache reads and reused captures cannot verify', async () => {
  for (const f of fixtures.slice(0, 4)) {
    for (const variant of ['traceId', 'requestId', 'alias', 'cached', 'captureId', 'long']) {
      const list: Event[] = []
      for (const e of events(f)) {
        const d = e.data
        if (e.type === 'tool/call') {
          if (variant === 'alias') d.name = d.name.replace('read_', 'lookup_')
          if (['traceId', 'requestId'].includes(variant))
            d.arguments = JSON.stringify({ ...JSON.parse(d.arguments), [variant]: randomUUID() })
          if (variant === 'long' && d.turn === 3) {
            for (let i = 0; i < 120; i++) {
              const callId = 'noise' + i
              list.push(
                {
                  seq: 0,
                  type: 'tool/call',
                  data: { turn: 3, step: i, callId, name: 'list_records', arguments: '{}' },
                },
                {
                  seq: 0,
                  type: 'tool/result',
                  data: {
                    turn: 3,
                    step: i,
                    message: { isError: false, toolCallId: callId, content: content('items') },
                  },
                },
              )
            }
          }
        }
        if (e.type === 'tool/result' && ['cached', 'captureId'].includes(variant))
          d.message.details = { [variant]: variant === 'cached' ? true : 'same' }
        list.push(e)
      }
      const db = new Personal(':memory:')
      try {
        feed(db, 'one', list)
        await db.drain(offline)
        assert.equal(
          db.panel().stats.personal,
          ['cached', 'captureId'].includes(variant) ? 0 : 1,
          f.id + ' ' + variant,
        )
      } finally {
        db.close()
      }
    }
  }
})
test('Questions, quotes, hypotheses and a fabricated wait branch provide no proof', () => {
  for (const line of [
    '如果单跑通过',
    '可能整组失败',
    '文档举例：单跑成功',
    '等时等待失败了吗？',
    '另一个项目的整组测试复测失败。',
  ])
    assert(observation(line, 'goal', 1).result.includes('unconfirmed'))
  const input: Input = {
    topic: 'order',
    previous: null,
    newFrom: 0,
    evidence: ['single', 'group'].map((action, i) => ({
      role: 'tool',
      action: [action],
      result: [i ? 'negative' : 'positive'],
      topic: ['order'],
    })),
  }
  const reply = {
    op: 'propose',
    evidence: [0, 1],
    method: { ...graph.order, steps: ['single', 'group'], branches: [graph.order.branches[0]] },
  }
  validated(input, reply)
  assert.throws(
    () => validated(input, { ...reply, method: { ...reply.method, branches: graph.order.branches } }),
    /unobserved/,
  )
  assert.throws(() =>
    validated(input, {
      ...reply,
      method: { ...reply.method, branches: [{ when: 'onlyGroup', then: 'timing' }] },
    }),
  )
})
function querySequence(change: string): Event[] {
  const list: Event[] = []
  const send = (type: string, data: any) => list.push({ type, data, seq: list.length })
  send('user/message', { source: { kind: 'user' }, content: content('排查同一目标的请求参数') })
  for (let i = 0; i < (change === 'short' ? 3 : 4); i++) {
    const id = 'tool' + i
    const params = {
      targetId: change === 'object' ? 'object' + i : 'local-marker',
      page: i % 2,
      limit: change === 'second' ? i % 2 : 1,
    }
    send('tool/call', {
      turn: 1,
      step: i,
      callId: id,
      name: 'query_records',
      arguments: JSON.stringify(params),
    })
    send('tool/result', {
      turn: 1,
      step: i,
      message: {
        toolCallId: id,
        isError: change === 'flip' ? i === 0 : !(i % 2),
        details: { fromCache: change === 'cached' },
        content: content('items'),
      },
    })
  }
  send('turn/end', { reason: { kind: 'completed' } })
  return list
}
test('ABAB request diagnosis is held, never a repair or business success', async () => {
  for (const k of ['ok', 'short', 'object', 'second', 'cached', 'flip']) {
    const l = new Personal(':memory:')
    try {
      feed(l, k, querySequence(k))
      let leaked = false
      await l.drain(async (input) => {
        if (input.mode !== 'diagnosis') return { op: 'none', evidence: [], method: null }
        leaked = JSON.stringify(input).includes('local-marker')
        return { op: 'propose', evidence: [0, 1, 2, 3], method: diagnostic }
      })
      assert.equal(leaked, false)
      assert.equal(l.panel().stats.sending, k === 'ok' ? 1 : 0, k)
    } finally {
      l.close()
    }
  }
})
test('Signed full packages reject changed bytes, expiry, version rollback and a superseded connection', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519'),
    key = publicKey.export({ format: 'pem', type: 'spki' }) as string
  const dir = temp(),
    base = 'https://team.intra/synap'
  const bundles = new Bundles(key, dir, '1.1.0-rc.1'),
    bytes = Buffer.from('package')
  let count = 0
  const manager = {
    async installBundle(path: string) {
      assert.deepEqual(readFileSync(path), bytes)
      count++
      return { application: 'restart-required' }
    },
  }
  const source =
    (version: string, change = '', expires = Date.now() + 90000) =>
    async (url: string) => {
      assert(url.startsWith(base + '/updates/'))
      const payload = JSON.stringify({
        version,
        expires,
        product: 'dsh-synap',
        sha256: createHash('sha256').update(bytes).digest('hex'),
      })
      const signature = sign(null, Buffer.from(payload), privateKey).toString('base64')
      if (url.endsWith('.tgz')) return change === 'data' ? Buffer.from('bad') : bytes
      return Buffer.from(JSON.stringify({ payload: change === 'sig' ? payload + ' ' : payload, signature }))
    }
  assert(newer('1.1.0-rc.10', '1.1.0-rc.2'))
  assert(!newer('1.1.0-rc.10', '1.1.0'))
  for (const c of ['data', 'sig', 'expired', 'switched'])
    await assert.rejects(
      bundles.install(
        base,
        manager,
        () => c !== 'switched',
        source('1.1.0-rc.2', c, c === 'expired' ? 1 : undefined),
      ),
    )
  assert.equal(count, 0)
  for (const v of ['1.1.0-rc.4', '1.1.0-rc.4', '1.1.0-rc.3'])
    assert.equal((await bundles.install(base, manager, () => true, source(v))).state, 'restart')
  assert.equal(count, 1)
})

test('One active library and five read-only MCP tools, preflight is read-only, old sessions never cross, explicit transfer only', async (t) => {
  const A = await backend(),
    B = await backend(),
    dir = temp(),
    dbFile = join(dir, 'personal.sqlite')
  let l = new Personal(dbFile)
  const tools = new Map<string, any>()
  const runtime = {
    tools: {
      register(x: any) {
        assert(!tools.has(x.name))
        tools.set(x.name, x)
        return () => {
          tools.delete(x.name)
        }
      },
    },
  }
  let c = new Connection(
    runtime,
    l,
    dir,
    A.url,
    undefined,
    () => true,
    () => {},
  )
  t.after(async () => {
    await c.close()
    l.close()
    await B.close()
    await A.close()
  })
  const traffic: string[] = []
  B.server.prependListener('request', (r) => {
    traffic.push(r.url!)
    r.on('data', (d) => traffic.push(String(d)))
  })
  const ref = await A.add(graph.order)
  await c.tick()
  assert.equal(c.status().tools.length, 5)
  assert.equal(c.status().mcp, 'ready')
  const previous = tools.get('mcp__synap__knowledge_get')
  c.refreshTools()
  await c.tick()
  assert.equal(c.status().mcp, 'ready')
  assert.equal(tools.size, 5)
  assert.equal(c.status().directPublication, true)
  assert.notEqual(previous, tools.get('mcp__synap__knowledge_get'))
  const lib = l.library,
    origin = l.origin
  const invoke = (name: string, args: unknown, s = 'agent') =>
    tools.get('mcp__synap__knowledge_' + name).execute(args, { agent: { session: { id: s } } })
  assert.equal((await invoke('get', ref)).item.id, ref.id)
  assert.equal((await invoke('search', { problem: 'order', raw: 'not allowed' })).state, 'unavailable')
  assert.equal((await invoke('search', { problem: 'order' })).methods.length, 1)
  assert.equal((await invoke('plan', { goals: intents(graph.first) })).paths[0].steps[0].item.id, ref.id)
  assert.equal((await invoke('hypotheses', { problem: 'order' })).published, false)
  assert(await invoke('related', { id: ref.id }))
  assert(!tools.has('mcp__synap__knowledge_report'))
  feed(l, 'old')
  await l.drain(offline)
  feed(l, 'oldpending', events(fixtures[1]))
  feed(l, 'private')
  l.protect('private')
  assert.equal((await invoke('get', ref, 'private')).state, 'unavailable')
  const stale = tools.get('mcp__synap__knowledge_get')
  const probe = await c.probe(B.url + '/mcp/')
  assert(probe.changed)
  assert.equal(probe.tools.length, 5)
  assert.equal(l.library, lib)
  assert(!traffic.some((r) => /proposals|check|installation|hashes|tools\/call|synthetic-object/.test(r)))
  await assert.rejects(c.connect(probe))
  assert.equal(l.library, lib)
  await c.connect({ ...probe, transfer: false })
  assert.notEqual(l.origin, origin)
  assert.equal(l.value('service'), B.url)
  assert.equal(l.panel().stats.sending, 0)
  assert.equal(l.panel().stats.pending, 0)
  assert.equal((await invoke('get', ref)).state, 'unavailable')
  assert.equal((await invoke('get', ref, 'old')).state, 'unavailable')
  assert.equal((await stale.execute(ref, { agent: { session: { id: 'new' } } })).state, 'unavailable')
  await l.drain(offline)
  await c.tick()
  assert.equal((await B.db.store.read('SELECT * FROM inbox')).length, 0)
  await c.close()
  l.close()
  assert.equal(tools.size, 0)
  l = new Personal(dbFile)
  c = new Connection(
    runtime,
    l,
    dir,
    A.url,
    undefined,
    () => true,
    () => {},
  )
  await c.tick()
  assert.equal(c.sync.endpoint, B.url)
  await c.connect({ ...(await c.probe(A.url)), transfer: false })
  assert.equal(l.origin, origin)
  assert.equal(l.panel().stats.pending, 1)
  assert.equal((await A.db.store.read('SELECT * FROM inbox')).length, 2)
  const restore = await A.db.bootstrap()
  await A.db.store.write(async (sql) => {
    await sql('UPDATE synap_meta SET epoch=gen_random_uuid()')
  })
  await c.tick()
  assert.equal(l.library, lib)
  assert.notEqual(l.value('epoch'), restore.epoch)
  await c.connect({ ...(await c.probe(B.url)), transfer: true })
  assert.equal((await B.db.store.read('SELECT * FROM inbox')).length, 1)
  assert.equal(tools.size, 5)
  assert.equal(c.status().directPublication, true)
  assert(!traffic.some((r) => /synthetic-object|local-marker/.test(r)))
  const bteam = l.library
  await B.db.store.write(async (sql) => {
    await sql('UPDATE synap_meta SET team_id=gen_random_uuid()')
  })
  feed(l, 'newpending', events(fixtures[2]))
  await l.drain(offline)
  await c.tick()
  assert(c.status().mismatch)
  assert.equal(l.library, bteam)
  assert.equal(tools.size, 0)
  assert.equal((await B.db.store.read('SELECT * FROM inbox')).length, 1)
})
test('37 prompts through real HTTP, reviewed routes, 2-hop continuation and counterexample stop', async (t) => {
  const srv = await backend(),
    { db } = srv,
    l = new Personal(':memory:'),
    sync = new Sync(l, srv.url)
  t.after(async () => {
    await sync.finish()
    l.close()
    await srv.close()
  })
  const candidate = (await replay(fixtures[0])).cards[0]
  await srv.add(graph.order)
  const b = await srv.add(graph.timing)
  await srv.add(candidate)
  const entry = intents(q.start[0])[0]
  for (const mode of ['keyword', 'field', 'structure', 'hybrid', 'shadow'] as const) {
    const [hit] = await db.planner.ranked(entry, 3, true, mode)
    assert.equal(hit.action, 'timing')
  }
  const req = randomUUID()
  assert.equal((await db.submit({ method: diagnostic, requestId: req }, randomUUID())).state, 'published')
  assert.equal(await db.relations.discover(), 2)
  assert.equal(await db.relations.discover(), 0)
  const links = await db.relations.list()
  assert.equal(links.length, 2)
  const age = links.find((v) => v.scope === 'age')!
  for (const link of links) {
    const ref = { id: link.id, revision: link.rev }
    await assert.rejects(db.relations.decide({ ...ref, action: 'approve' }), /independent trial/)
    await db.relations.vote({
      ...ref,
      installation: randomUUID(),
      verdict: 'supports',
      protocol: 'paired-repeat-v1',
    })
    await db.relations.decide({ ...ref, action: 'approve' })
  }
  assert.equal(Object.values(q).flat().length, 37)
  for (const [i, query] of q.start.entries()) {
    const r = await sync.recall(randomUUID(), frame(query), 1200)
    const real = i < 5 || i === 14
    assert.equal(r.includes('等时等待也能复现'), real, query)
    if (real) assert(r.includes('分段计时'), query)
    assert(!r.includes('独立读回'), query)
    assert(Buffer.byteLength(r) <= 600)
  }
  for (const group of ['ok', 'neg', 'exclude'])
    for (const query of q[group]) {
      const id = randomUUID()
      const hint = await sync.recall(id, frame(q.start[0]), 1200)
      assert(hint.includes('分段计时'), query)
      assert.equal(await sync.recall(id, frame(q.start[0]), 1200), '')
      const r = await sync.recall(id, frame(query), 1200)
      assert.equal(r.includes('独立读回'), group === 'ok', query)
      if (group === 'ok') assert(r.includes('若缓存'))
    }
  const last = randomUUID()
  await sync.recall(last, frame(graph.first), 1200)
  await db.relations.vote({
    id: age.id,
    revision: age.rev + 1,
    installation: randomUUID(),
    verdict: 'refutes',
    protocol: 'paired-repeat-v1',
  })
  assert(!(await sync.recall(last, frame(graph.next), 1200)).includes('独立读回'))
  await db.govern(b.id, 'delete', 1)
  assert(!(await sync.recall(randomUUID(), frame(graph.first), 1200)).includes('分段计时'))
})

import { demo, score, freeze } from '../evals/transfer.js'
test('Paired 24-task holdout blocks contamination, task reuse, unequal conditions and missing independent checks', () => {
  const { f, rows } = demo()
  assert.equal(score(f, rows).summary.length, 8)
  for (const arm of new Set(rows.map((r) => r.arm)))
    assert.equal(new Set(rows.filter((r) => r.arm === arm).map((r) => r.position)).size, 8)
  assert.throws(() => freeze({ ...f.manifest, trainingProjects: ['hold3'] }))
  assert.throws(() => freeze({ ...f.manifest, trainingFamilies: ['composenew5'] }))
  assert.throws(() => score(f, rows.slice(1)))
  for (const change of [
    { arm: rows[1].arm },
    { model: rows[0].tools },
    { reviewer: rows[0].executor },
    { independentCheck: rows[1].independentCheck },
  ]) {
    assert.throws(() => score(f, [{ ...rows[0], ...change }, ...rows.slice(1)]))
  }
  const result = score(f, [{ ...rows[0], tokens: 2001 }, ...rows.slice(1)])
  assert.equal(result.summary.find((s) => s.arm === rows[0].arm)?.overBudget, 1)
})

test('Repeated full proof after one temporary conflict is independent of batch timing', async () => {
  for (const stagger of [true, false]) {
    const l = new Personal(':memory:')
    try {
      for (let k = 0; k < 3; k++)
        for (const row of events({ ...fixtures[0], events: ['bad', 'invalidate', 'ok', 'ok'] })) {
          feed(l, 'same', [row])
          if (stagger && row.type === 'turn/end') await l.drain(offline)
        }
      await l.drain(offline)
      assert.equal(l.panel().stats.sending, 1)
    } finally {
      l.close()
    }
  }
})
