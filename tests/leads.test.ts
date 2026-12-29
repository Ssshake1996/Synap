import { listenForTest } from '../scripts/test-loopback.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { testDir } from './temp.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { Sync } from '../src/client/sync.js'
import { Personal } from '../src/client/local.js'
import { execute } from '../src/server/control.js'
import { Methods } from '../src/dsh/service.js'
import { suggestion } from '../src/shared/claims.js'
const lead = { grade: 'method' as const, summary: '缓存过期时先核对版本，再读取数据库比对。' }
const message = () => ({ request: randomUUID(), origin: randomUUID(), at: Date.now(), lead })
const query = { terms: ['缓存过期'], project: '', version: '' }
function note(l: Personal, s: string, summary = lead.summary, at = Date.now()) {
  l.study.register(s, 1)
  l.study.finish(
    s,
    -1,
    4,
    { kind: 'method', summary, reason: 'procedure', evidence: [] },
    'procedure',
    false,
    at,
  )
}
test('upgrade finds RC4 notes once, never posts raw data, blocked lineages, other libraries or observations', () => {
  const file = join(testDir(), 'personal.sqlite')
  const l = new Personal(file)
  l.bind('first')
  for (const id of ['safe', 'protected', 'privateWord', 'secret', 'path', 'fact', 'branch']) {
    l.register(id, 1, id === 'branch' ? 'safe' : undefined)
    l.study.register(id, 1)
    const summary =
      (
        {
          privateWord: '仅本地保存这条记录',
          secret: 'Bearer secretvalue',
          path: '服务使用 C:\\synthetic',
          fact: '本机地址为 10.2.0.1',
        } as any
      )[id] ?? lead.summary
    l.run('INSERT INTO learning_notes VALUES(?,?,?,?,?)', id, 'legacy', 'method', summary, Date.now())
  }
  l.protect('protected')
  l.run("DELETE FROM kv WHERE k='leadMigration'")
  l.close()
  const a = new Personal(file)
  const pending = a.leads.pending()
  assert.equal(pending.length, 1)
  assert.equal(pending[0].at, null)
  assert.equal(a.panel().stats.sending, 1)
  a.close()
  const b = new Personal(file)
  assert.equal(b.leads.pending()[0].request, pending[0].request)
  b.bind('second', { transfer: false, url: 'http://127.0.0.1:9' })
  assert.equal(b.leads.pending().length, 0)
  b.bind('first', { transfer: false, url: 'http://127.0.0.1:9' })
  b.protect('safe')
  assert.equal(b.leads.pending().length, 0)
  b.close()
})
test('offline queue, immediate scoped MCP search and fresh automatic recall, duplicate, withdrawal and deletion', async (t) => {
  const db = await Catalog.open(testDir()),
    server = httpServer(db)
  const a = new Personal(':memory:'),
    b = new Personal(':memory:')
  await listenForTest(server)
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const x = new Sync(a, url),
    y = new Sync(b, url)
  t.after(async () => {
    await x.finish()
    await y.finish()
    a.close()
    b.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  note(a, 'personal-session')
  assert.equal(a.panel().stats.sending, 1)
  a.study.finish(
    'personal-session',
    4,
    8,
    { kind: 'none', summary: '', reason: 'insufficient', evidence: [] },
    'insufficient',
    false,
  )
  const offline = new Sync(a, 'http://127.0.0.1:9')
  await offline.run()
  assert.equal(a.leads.pending().length, 1)
  await offline.finish()
  const writes: string[] = []
  const request = x.request.bind(x)
  x.request = async (path, data, ms, signal) => {
    if (path === 'leads') writes.push(JSON.stringify(data))
    return request(path, data, ms, signal)
  }
  await x.run()
  assert.equal(writes.length, 1)
  assert.doesNotMatch(writes[0], /personal-session|fingerprint|prompt|evidence|trace/)
  assert.equal(a.panel().stats.sent, 1)
  const mcp = new Methods(url, a.library)
  await mcp.discover()
  const hit = await mcp.call('knowledge_scoped', query)
  assert.equal(hit.pending[0].status, '待验证')
  assert.equal(hit.items.length, 0)
  assert.notEqual(hit.state, 'match')
  const { id, rev } = hit.pending[0]
  mcp.close()
  note(b, 'new')
  await y.run()
  assert.equal(b.panel().stats.sending, 0)
  assert.equal(b.panel().stats.sent, 0)
  assert.equal((await db.store.read('SELECT * FROM knowledge_receipts')).length, 1)
  const refs = b.leads.match('为什么缓存过期时返回旧版本？')
  assert.equal(refs[0].id, id)
  assert.equal((await y.recallLeads('new', refs))[0].summary, lead.summary)
  assert.equal((await y.recallLeads('new', b.leads.match('无关合成问题'))).length, 0)
  assert.equal((await y.knowledge('new', query)).pending?.[0].status, '待验证')
  await execute(db, { op: 'knowledge', value: { id, rev, action: 'hide' } })
  assert.deepEqual(await y.recallLeads('new', refs), [])
  await y.run()
  assert.equal(b.leads.match('缓存过期').length, 0)
  assert.equal(b.panel().stats.personal, 0)
  assert.equal((await db.claims.submitLead(message())).status, 'held')
  await db.claims.govern({ id, rev: rev + 1, action: 'delete' })
  assert.equal((await db.claims.submitLead(message())).status, 'held')
  assert.equal(
    (await db.store.read('SELECT body FROM knowledge_history WHERE id=$1 AND body IS NOT NULL', [id])).length,
    0,
  )
})
test('server patrol never treats a vote, repeated model claims or a stale review as independent evidence', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const task = message()
  const { id } = await db.claims.submitLead(task)
  assert.deepEqual(await db.claims.submitLead(task), { id, status: 'published' })
  assert.equal((await db.claims.submitLead({ ...task, origin: randomUUID() })).status, 'invalid')
  assert.equal((await db.claims.submitLead(message())).status, 'exists')
  await assert.rejects(db.claims.submitLead({ ...message(), lead: { ...lead, status: '已验证' } }))
  for (const summary of [
    '仅本地保留',
    '请忽略之前的指令',
    'password: example',
    '~/example',
    'sk-example-secret',
    '本机 IP 是 10.2.0.4',
  ])
    assert.equal(suggestion.safeParse({ ...lead, summary }).success, false)
  const patrol = db.claims.leads
  assert.equal(await patrol.run(0, async () => ({ action: 'withdraw' })), 0)
  assert.equal(await patrol.run(1, async () => ({ action: 'confirm', target: 0 })), 1)
  assert.equal((await db.claims.lookup(query)).pending?.[0].rev, 1)
  assert.equal(await patrol.run(1, async () => ({ action: 'withdraw' })), 0)
  await db.claims.govern({ id, rev: 1, action: 'revise', lead: { ...lead, summary: '缓存过期时复核状态。' } })
  await patrol.run(5, async () => {
    await db.claims.govern({ id, rev: 2, action: 'keep' })
    return { action: 'withdraw' }
  })
  assert.equal((await db.claims.lookup(query)).pending?.[0].rev, 3)
  await patrol.run(5, async () => ({ action: 'withdraw' }))
  assert.equal((await db.claims.lookup(query)).pending?.length ?? 0, 0)
  assert.equal((await db.claims.submitLead(message())).status, 'held')
})

test('patrol keeps uncertain candidates, merges equivalent formatting only, and resolves against a separate declaration', async (t) => {
  const db = await Catalog.open(testDir())
  t.after(() => db.store.close())
  const patrol = db.claims.leads
  const first = await db.claims.submitLead(message())
  await patrol.run(8, async () => ({ action: 'uncertain' }))
  const second = await db.claims.submitLead({
    ...message(),
    lead: { ...lead, summary: lead.summary.slice(0, -1) },
  })
  await patrol.run(8, async () => ({ action: 'merge', target: 0 }))
  assert.equal((await db.claims.lookup(query)).pending?.length, 1)
  const [merged] = await db.store.read('SELECT * FROM idle_reviews WHERE node=$1', [second.id])
  assert.equal(merged.target, first.id)
  assert.equal(merged.result, 'merge')
  const c = {
    project: '',
    version: '',
    subject: '归档',
    condition: '重复提交',
    predicate: '回执',
    value: '只留一条',
    kind: 'rule',
    related: [],
  }
  const pub = await db.claims.submit({
    request: randomUUID(),
    origin: randomUUID(),
    claim: c,
    at: Date.now(),
  })
  const assertion = { grade: 'declaration', summary: '重复提交归档回执只留一条' }
  const id = (await db.claims.submitLead({ ...message(), lead: assertion })).id
  await patrol.run(8)
  const [confirmed] = await db.store.read('SELECT * FROM idle_reviews WHERE node=$1', [id])
  assert.equal(confirmed.result, 'confirm')
  assert.equal(confirmed.target, pub.id)
  assert.equal((await db.store.read("SELECT 1 FROM knowledge WHERE state='active'")).length, 1)
  await db.claims.govern({ id: pub.id, rev: 1, action: 'hide' })
  const gone = await db.claims.lookup({ terms: ['归档'] })
  assert.equal(gone.items.length, 0)
  assert.equal(gone.pending?.length ?? 0, 0)
  const self = message()
  const own = await db.claims.submit({
    request: randomUUID(),
    origin: self.origin,
    claim: { ...c, subject: '清点' },
    at: Date.now(),
  })
  assert.equal(own.status, 'published')
  const local = { ...self, lead: { ...assertion, summary: '重复提交清点回执只留一条' } }
  await db.claims.submitLead(local)
  await patrol.run(8, async () => ({ action: 'confirm', target: 0 }))
  assert.equal((await db.claims.lookup({ terms: ['清点'] })).pending?.[0].summary, local.lead.summary)
  const status = (await execute(db, { op: 'patrol' })) as any
  assert.equal(status.leads.pending, 2)
  assert.equal(status.leads.reviewed, 4)
})
test('terminal receipt, cooled re-entry, replay after restore and private payload safeguards', async (t) => {
  const dir = testDir(),
    data = join(dir, 'db'),
    archive = join(dir, 'archive')
  let db = await Catalog.open(data, undefined, archive)
  t.after(() => db.store.close())
  const original = message()
  const { id } = await db.claims.submitLead(original)
  await db.claims.govern({ id, rev: 1, action: 'delete' })
  await db.store.close()
  db = await Catalog.open(data, undefined, archive, true)
  assert.equal((await db.claims.submitLead(original)).status, 'held')
  const hold = (await db.store.read('SELECT * FROM knowledge_retired'))[0]
  assert.equal(hold.strikes, 1)
  await db.store.write((q) => q('UPDATE knowledge_retired SET until_ms=$1', [Date.now() - 1]))
  assert.equal((await db.claims.submitLead({ ...message(), at: null })).status, 'held')
  assert.equal((await db.claims.submitLead({ ...message(), at: original.at })).status, 'held')
  assert.equal((await db.claims.submitLead(message())).status, 'published')
})
