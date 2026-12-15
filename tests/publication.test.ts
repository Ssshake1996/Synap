import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Catalog } from '../src/server/catalog.js'
import { execute } from '../src/server/control.js'
import { serverAgent } from '../src/server/agent.js'
import { httpServer } from '../src/server/http.js'
import { Personal } from '../src/client/local.js'
import { Sync } from '../src/client/sync.js'
import { fp, type Method } from '../src/shared/method.js'
import { events, fixtures, offline } from '../examples/replay.js'

const root = () => mkdtempSync(join(tmpdir(), 'synap-release-'))
const method: Method = {
  problem: 'order',
  preconditions: ['serial', 'isolate'],
  steps: ['single', 'group'],
  branches: [{ when: 'onlyGroup', then: 'shared' }],
  verify: 'reproduce',
  stop: 'order',
}
const another: Method = { ...method, preconditions: ['serial'] }
const oneDay = 86400000

test('Atomic direct publication deduplicates before response and restricts later corrections to the server', async (t) => {
  const dir = root(),
    db = await Catalog.open(dir)
  t.after(async () => {
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const requestId = randomUUID(),
    installation = randomUUID()
  const a = await db.submit({ requestId, method }, installation)
  assert.equal(a.state, 'published')
  assert.equal((await db.search('order'))[0].id, a.target)
  assert.equal((await db.submit({ requestId, method }, installation)).state, 'published')
  assert.equal((await db.submit({ requestId: randomUUID(), method }, randomUUID())).state, 'exists')
  assert.equal((await db.bootstrap()).cursor, 1)
  await assert.rejects(db.submit({ requestId, method: another }, installation), /id_mismatch/)
  const id = a.target
  assert.equal(
    (await db.submit({ requestId: randomUUID(), method: another, base: { id, revision: 1 } }, randomUUID()))
      .state,
    'stale',
  )
  const correction = (await execute(db, { op: 'correct', id, revision: 1, method: another })) as any
  assert.equal(correction.state, 'published')
  assert.equal((await db.get(id)).revision, 2)
  await assert.rejects(execute(db, { op: 'publish', request: requestId }))
  await db.govern(id, 'hide', 2)
  assert.equal(await db.get(id), null)
  assert.equal((await db.queue()).pending.length, 0)
})

test('Count only server deletions. Cooldowns double up to 30 days, expire without replay, and survive restarts', async (t) => {
  const dir = root()
  let db = await Catalog.open(dir)
  t.after(async () => {
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const initial = Date.now()
  t.mock.method(Date, 'now', () => initial)
  let at = initial
  const clock = (n: number) => {
    at = n
    ;(Date.now as any).mock.mockImplementation(() => at)
  }
  const submit = (when: number) =>
    db.submit({ requestId: randomUUID(), method, verifiedAt: when }, randomUUID())
  let a = await submit(at)
  const hash = fp(method)
  const ids = new Set()
  for (const [i, days] of [1, 2, 4, 8, 16, 30, 30].entries()) {
    assert.equal(a.state, 'published')
    assert(!ids.has(a.target))
    ids.add(a.target)
    await db.govern(a.target, 'delete', 1)
    assert.equal((await db.check([hash]))[hash], 'banned')
    const retryAt = at + days * oneDay
    if (i === 1) {
      await db.store.close()
      db = await Catalog.open(dir)
    }
    for (let n = 0; n < 3; n++) assert.equal((await submit(at)).state, 'banned')
    const [rule] = await db.store.read('SELECT strikes,retry_ms FROM bans WHERE hash=$1', [hash])
    assert.equal(rule.strikes, i + 1)
    assert.equal(Number(rule.retry_ms), retryAt)
    clock(retryAt - 1)
    assert.equal((await submit(at)).state, 'banned')
    clock(retryAt)
    assert.equal((await db.check([hash]))[hash], 'missing')
    assert.equal((await submit(at - 1)).state, 'stale')
    assert.equal((await db.search('order')).length, 0)
    a = await submit(at)
  }
  assert.equal(ids.size, 7)
  assert.equal((await db.search('order')).length, 1)
})

test('A pre-upgrade deletion without a timestamp starts one timed cooldown and drops the legacy fingerprint', async (t) => {
  const dir = root(),
    archive = join(dir, 'governance', 'permanent.jsonl')
  let db = await Catalog.open(dir)
  t.after(async () => {
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const a = await db.submit({ requestId: randomUUID(), method }, randomUUID())
  await db.govern(a.target, 'delete', 1)
  const row = JSON.parse(readFileSync(archive, 'utf8'))
  delete row.at
  writeFileSync(archive, JSON.stringify(row) + '\n')
  await db.store.read('DELETE FROM deletion_events')
  await db.store.read('UPDATE bans SET strikes=0,retry_ms=0')
  await db.store.read('INSERT INTO fingerprints(hash,id) VALUES($1,$2)', [fp(method), a.target])
  await db.store.close()
  db = await Catalog.open(dir)
  const [rule] = await db.store.read('SELECT strikes,retry_ms FROM bans')
  assert.equal(rule.strikes, 1)
  assert.ok(Number(rule.retry_ms) > Date.now())
  await db.store.close()
  db = await Catalog.open(dir)
  assert.deepEqual((await db.store.read('SELECT strikes,retry_ms FROM bans'))[0], rule)
  t.mock.method(Date, 'now', () => Number(rule.retry_ms))
  assert.equal((await db.check([fp(method)]))[fp(method)], 'missing')
})
test('An upgraded library rechecks pending and held methods, rejects malformed legacy bodies and preserves terminal decisions', async (t) => {
  const dir = root(),
    installation = randomUUID()
  let db = await Catalog.open(dir)
  t.after(async () => {
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const add = async (state: string, body: any, hash: string) => {
    const request = randomUUID()
    await db.store.read(
      'INSERT INTO inbox(request,installation,digest,hash,topic,card,state) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [request, installation, hash, hash, 'order', JSON.stringify(body), state],
    )
    return request
  }
  const ids = [
    await add('pending', method, fp(method)),
    await add('hold', another, fp(another)),
    await add('hold', { ...method, untrusted: 'x' }, 'd'.repeat(64)),
    await add('rejected', null, 'e'.repeat(64)),
  ]
  await db.store.close()
  db = await Catalog.open(dir)
  const statuses = (await db.status([], ids)).receipts
  assert.deepEqual(
    ids.map((id) => statuses.find((r) => r.request === id)?.state),
    ['published', 'published', 'rejected', 'rejected'],
  )
  assert.equal((await db.bootstrap()).cursor, 2)
  assert.equal((await db.queue()).pending.length, 0)
  assert.equal((await db.search('order')).length, 2)
})

test('A protected pre-upgrade session and its successors stay local. A new marked conversation can contribute a validated method', async (t) => {
  const dir = root(),
    file = join(dir, 'personal.sqlite')
  const old = new Personal(file)
  old.register('old')
  old.protect('old')
  old.set('private', '1')
  old.run("DELETE FROM kv WHERE k='sharingV2'")
  old.close()
  const p = new Personal(file)
  t.after(() => {
    p.close()
    rmSync(dir, { recursive: true, force: true })
  })
  p.register('branch', 0, 'old')
  for (const id of ['old', 'branch', 'new']) {
    const fixture = { ...fixtures[0], private: true }
    for (const e of events(fixture)) p.ingest(id, e)
  }
  await p.drain(offline)
  assert(p.privateMode('old') && p.privateMode('branch') && !p.privateMode('new'))
  assert.deepEqual(
    p.rows('SELECT DISTINCT s FROM outbox').map((x) => x.s),
    ['new'],
  )
  assert.doesNotMatch(JSON.stringify(p.rows('SELECT body FROM outbox')), /仅本地|synthetic-object|password/i)
  assert.ok(p.panel().personal[0].detail?.counterexample)
})

test('Two clients see a new method without moderation. Deletion suppresses stale work and a new independent verification can re-enter after expiry', async (t) => {
  const dir = root(),
    db = await Catalog.open(dir),
    http = httpServer(db)
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const url = 'http://127.0.0.1:' + (http.address() as any).port
  const p = new Personal(':memory:'),
    q = new Personal(':memory:')
  const a = new Sync(p, url),
    b = new Sync(q, url)
  t.after(async () => {
    http.closeAllConnections()
    http.close()
    p.close()
    q.close()
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const verify = async (name: string) => {
    for (const event of events(fixtures[0])) p.ingest(name, event)
    await p.drain(offline)
  }
  await verify('one')
  const original = p.get('SELECT request,hash FROM outbox')
  await a.run()
  await b.run()
  assert.equal(q.panel().stats.sent, 0)
  const first = q.get('SELECT id,revision FROM team')
  assert(first)
  assert.equal(p.panel().sent[0].state, 'published')
  await db.govern(first.id, 'delete', 1)
  await a.run()
  await b.run()
  assert.equal(q.get('SELECT count(*) n FROM team').n, 0)
  assert.equal(p.panel().stats.personal, 0)
  await verify('two')
  assert.equal(p.panel().stats.sending, 0)
  const until = Number((await db.store.read('SELECT retry_ms FROM bans'))[0].retry_ms)
  t.mock.method(Date, 'now', () => until + 500)
  await a.run()
  assert.equal((await db.queue()).active.length, 0)
  // An old turn processed late must neither republish nor prevent a valid sibling in the same batch.
  for (const event of events(fixtures[0])) p.ingest('delayed', { ...event, time: until - 1 })
  await p.drain(offline)
  const delayed = p.get("SELECT request,body FROM outbox WHERE s='delayed'")
  assert.equal(JSON.parse(delayed.body).verifiedAt, until - 1)
  await verify('three')
  assert.equal(p.panel().stats.sending, 1) // One fingerprint and two separate, dated proofs.
  assert.equal(p.get("SELECT count(*) AS n FROM outbox WHERE state='queued'").n, 2)
  await a.run()
  await b.run()
  assert.equal(p.get('SELECT state FROM outbox WHERE request=?', delayed.request).state, 'stale')
  assert.equal(p.get("SELECT hash FROM issues WHERE s='delayed'").hash, null)
  assert.equal((await db.queue()).active.length, 1)
  assert.notEqual(q.get('SELECT id FROM team').id, first.id)
  assert.equal(p.get('SELECT state FROM outbox WHERE request=?', original.request).state, 'banned')
  assert.equal(p.get('SELECT count(*) AS n FROM banned').n, 0)
})

test('The server Agent configuration is optional, local and never included in the team interface', async (t) => {
  const dir = root(),
    file = join(dir, 'agent.json')
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(await serverAgent({}), null)
  writeFileSync(file, JSON.stringify({ url: 'http://127.0.0.1:8888/v1/chat/completions', model: 'internal' }))
  const input = await serverAgent({ SYNAP_AGENT_CONFIG: file, SYNAP_MODEL_KEY: 'sentinel' })
  assert.equal(input?.model, 'internal')
  assert.equal(input?.key, 'sentinel')
  await assert.rejects(
    serverAgent({ SYNAP_MODEL_URL: 'https://203.0.113.9/v1/chat/completions', SYNAP_MODEL: 'test' }),
  )
})
