// Isolated synthetic workload. Never accepts the service's DATABASE_URL.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { Catalog, features } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { methodTerms, type Method } from '../src/shared/method.js'
import { intents } from '../src/client/frame.js'
import assert from 'node:assert/strict'
const n = Number(process.argv[2] || 10000)
const clients = Number(process.argv[3] || 8)
if (
  !Number.isInteger(n) ||
  n < 100 ||
  n > 100000 ||
  !Number.isInteger(clients) ||
  clients < 1 ||
  clients > 24
)
  throw Error('invalid workload')
const url = process.env.SYNAP_BENCH_URL
if (url && !/^\/synap_bench_[a-z0-9_]+$/.test(new URL(url).pathname))
  throw Error('use a fresh dedicated synap_bench_* database')
mkdirSync('.work', { recursive: true })
const db = await Catalog.open(mkdtempSync('.work/load-'), url)
const http = httpServer(db)
const a: Method = {
  problem: 'order',
  preconditions: ['serial', 'clock'],
  steps: ['single', 'group', 'wait'],
  branches: [{ when: 'waitFails', then: 'timing' }],
  verify: 'reproduce',
  stop: 'order',
}
const b: Method = {
  problem: 'slow',
  preconditions: ['clock', 'compare'],
  steps: ['baseline', 'stages'],
  branches: [{ when: 'timeout', then: 'logs' }],
  verify: 'baseline',
  stop: 'incomparable',
}
const noise: Method = { ...a, branches: [{ when: 'onlyGroup', then: 'shared' }] }
try {
  const q = db.store.read
  assert.equal((await q('SELECT id FROM methods LIMIT 1')).length, 0, 'requires an empty database')
  const begin = performance.now()
  await q(
    `INSERT INTO methods(id,rev,state,topic,card,features,terms)
   SELECT gen_random_uuid(),1,'active','order',$2::jsonb,$3::vector,$4::text[] FROM generate_series(1,$1::int)`,
    [n, JSON.stringify(noise), features(noise), methodTerms(noise)],
  )
  for (const method of [a, b]) {
    const requestId = randomUUID()
    await db.submit({ requestId, method }, randomUUID())
    await db.decide(requestId, { decision: 'publish', target: null }, 'operator')
  }
  await q('ANALYZE methods')
  const seedMs = Math.round(performance.now() - begin)
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r))
  const address = 'http://127.0.0.1:' + (http.address() as any).port + '/v2/plan'
  const goals = intents({ goals: [{ problem: 'order', kind: 'observed', when: 'waitFails' }] })
  const measure = async () => {
    const t = performance.now()
    const r = await fetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goals }),
    })
    assert.equal(r.status, 200)
    const result: any = await r.json()
    assert.deepEqual(
      result.paths[0].steps.map((s: any) => s.action),
      ['timing', 'stages'],
    )
    return performance.now() - t
  }
  const cold = await measure()
  const ms: number[] = []
  const start = performance.now()
  await Promise.all(
    Array.from({ length: clients }, async () => {
      for (let i = 0; i < 20; i++) ms.push(await measure())
    }),
  )
  const wall = performance.now() - start
  ms.sort((a, b) => a - b)
  const p = (fraction: number) => +ms[Math.ceil(fraction * ms.length) - 1].toFixed(2)
  const [{ server, vector }] = await q(
    "SELECT current_setting('server_version') AS server,extversion AS vector FROM pg_extension WHERE extname='vector'",
  )
  const stamp = await db.bootstrap()
  const found = await db.search('slow', 1)
  await db.govern(found[0].id, 'delete', 1)
  assert.equal(
    await db.planner.current({ epoch: stamp.epoch, cursor: stamp.cursor, generation: stamp.generation }),
    false,
  )
  assert.equal((await db.planner.resolve({ goals })).paths[0].steps.length, 1)
  assert.equal((await db.feed(stamp.epoch, stamp.cursor)).changes[0].kind, 'delete')
  console.log(
    JSON.stringify({
      server,
      vector,
      syntheticDistractors: n,
      seedMs,
      clients,
      requests: ms.length,
      cold: +cold.toFixed(2),
      p50: p(0.5),
      p95: p(0.95),
      p99: p(0.99),
      max: p(1),
      qps: Math.round((1000 * ms.length) / wall),
      over270: ms.filter((v) => v >= 270).length,
      retraction: true,
    }),
  )
} finally {
  http.closeAllConnections()
  http.close()
  await db.store.close()
}
