// Replay only synthetic tool proposals, never session exports. The expected
// labels score retrieval after the server has accepted or rejected each event.
import { readFileSync, realpathSync } from 'node:fs'
import { join, resolve, relative, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { testWorkspace } from '../scripts/test-temp.ts'
import { Personal } from '../src/client/local.ts'
import { Sync } from '../src/client/sync.ts'
import { Catalog } from '../src/server/catalog.ts'
import { httpServer } from '../src/server/http.ts'
import { utterances } from './conversation-cases.mjs'

const root = resolve(import.meta.dirname, '..')
const file = realpathSync(process.argv[2])
if (!relative(root, file).startsWith('.work' + sep) || !file.endsWith('.jsonl'))
  throw Error('Use a synthetic ledger in .work')
const rows = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
const results = []
assert.equal(rows.length, utterances.length * 3)
for (let round = 1; round <= 3; round++) {
  const ws = testWorkspace(),
    db = await Catalog.open(join(ws.path, 'db')),
    http = httpServer(db)
  await new Promise((r) => http.listen(0, '127.0.0.1', r))
  const url = 'http://127.0.0.1:' + http.address().port
  const a = new Personal(':memory:'),
    b = new Personal(':memory:')
  const author = new Sync(a, url),
    reader = new Sync(b, url)
  try {
    await author.run()
    await reader.run()
    assert.ok(author.online && reader.online)
    const ids = new Set()
    for (const [id, text] of utterances) {
      const row = rows.find((r) => r.round === round && r.id === id)
      assert.ok(row)
      const s = randomUUID()
      const send = (type, data) => a.ingest(s, { type, data, seq: (a.seq(s) ?? -1) + 1, time: Date.now() })
      send('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
      if (row.proposal) send('tool/call', { name: 'synap_learn', arguments: { entries: row.proposal } })
      if (row.review) send('tool/call', { name: 'synap_review', arguments: row.review })
      send('turn/end', { reason: { kind: 'completed' } })
      const out = a.claims.pending().filter((x) => x.s === s)
      assert.deepEqual(
        out.map((x) => JSON.parse(x.body)),
        row.claims,
      )
      if (!labels['talk-' + id]) assert.equal(out.length, 0)
      if (row.passed && out.length === 1) ids.add(id)
    }
    const queued = a.claims.pending().length
    await author.run()
    await reader.run()
    assert.equal(a.claims.pending().length, 0)
    let found = 0,
      definitions = 0
    const missed = []
    for (const id of ids) {
      const [project, version, subject] = labels['talk-' + id]
      const q = b.claims.match(project + ' ' + version + '，' + subject + ' 的现有约定是什么？')
      if (!q) {
        missed.push([id, 'no_local_match'])
        continue
      }
      const result = await reader.knowledge('public', q)
      const record = rows.find((r) => r.round === round && r.id === id).claims[0]
      if (
        result.items.some(
          (i) =>
            i.claim.subject === record.subject &&
            i.claim.value === record.value &&
            i.claim.condition === record.condition,
        )
      ) {
        if (record.condition) assert.ok(result.unconfirmed?.length)
        found++
      } else if (
        record.kind === 'definition' &&
        result.definition?.subject === record.subject &&
        result.definition?.value === record.value &&
        result.state === 'insufficient' &&
        !result.items.length
      )
        definitions++
      else missed.push([id, result.state])
      const wrong = b.claims.match(project + ' v991，' + subject + ' 的现有约定是什么？')
      assert.ok(!wrong || wrong.transferOnly)
    }
    results.push({ round, queued, exact: ids.size, found, definitions, missed })
  } finally {
    author.stop()
    reader.stop()
    http.closeAllConnections()
    await new Promise((r) => http.close(r))
    a.close()
    b.close()
    await db.store.close()
    ws.remove()
  }
}
console.log(JSON.stringify(results))
