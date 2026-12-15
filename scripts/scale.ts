import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Catalog, edges, features } from '../src/server/catalog.js'
import { type Method } from '../src/shared/method.js'
mkdirSync('.work', { recursive: true })
mkdirSync('output/qa', { recursive: true })
const root = mkdtempSync('.work/scale-')
const n = Number(process.argv[2] || 30000)
if (!Number.isSafeInteger(n) || n < 100 || n > 150000) throw Error('100..150000')
const c = await Catalog.open(root)
const q = c.store.read
const t = performance.now()
const card: Method = {
  problem: 'order',
  preconditions: ['serial', 'isolate', 'clock'],
  steps: ['single', 'group', 'reverse', 'wait'],
  branches: [
    { when: 'onlyGroup', then: 'shared' },
    { when: 'waitFails', then: 'timing' },
  ],
  verify: 'reproduce',
  stop: 'order',
}
const queryVec = features(card)
const plans: any = {}
const result: any = {
  n,
  backend:
    'PGlite / single process / warm cache / synthetic rows; identical body for payload sizing, synthetic feature vectors, no model or network',
  latencyMs: {},
}
try {
  console.log('seeding', n)
  await q(
    `INSERT INTO methods SELECT md5(i::text)::uuid,1,'active',CASE WHEN i%4=0 THEN 'order' ELSE 'other'||(i%42) END,$2::jsonb,ARRAY(SELECT (sin(i*k*0.731)+1)::real FROM generate_series(1,96) AS k)::vector, now()-(i*interval '1 second') FROM generate_series(1,$1::int) AS i`,
    [n, JSON.stringify(card)],
  )
  await q(
    `INSERT INTO changes SELECT i,md5(i::text)::uuid,1,'publish' FROM generate_series(1,$1::int) AS i`,
    [n],
  )
  await q('UPDATE synap_meta SET cursor=$1', [n])
  const e = edges('placeholder', card)
  await q(
    `INSERT INTO edges SELECT id,1,replace(x->>0,'placeholder',id::text),x->>1,x->>2 FROM methods CROSS JOIN jsonb_array_elements($1) AS x`,
    [JSON.stringify(e)],
  )
  for (const table of ['methods', 'changes', 'edges']) await q('ANALYZE ' + table)
  const id = (await q("SELECT md5('40')::uuid id"))[0].id
  const { epoch } = await c.bootstrap()
  result.edges = Number((await q('SELECT count(*) AS n FROM edges'))[0].n)
  result.seedSeconds = Math.round((performance.now() - t) / 1000)
  const tests: Record<string, [string, any[]]> = {
    topic: [
      "SELECT id,rev,card FROM methods WHERE topic=$1 AND state='active' ORDER BY updated DESC,id LIMIT 10",
      ['order'],
    ],
    edges: ['SELECT src,rel,dst FROM edges WHERE owner=$1', [id]],
    ann: [
      "SELECT id,rev,card FROM methods WHERE state='active' AND topic=$1 ORDER BY features <=> $2::vector LIMIT 8",
      ['order', queryVec],
    ],
    page: ['SELECT * FROM changes WHERE n>$1 AND n<=$2 ORDER BY n', [n - 128, n]],
  }
  for (const [key, [sql, args]] of Object.entries(tests))
    plans[key] = (await q('EXPLAIN (ANALYZE,BUFFERS) ' + sql, args)).map((x) => x['QUERY PLAN'])
  const run: Record<string, () => Promise<any>> = {
    ...Object.fromEntries(Object.entries(tests).map(([k, [s, a]]) => [k, () => q(s, a)])),
    feed128: () => c.feed(epoch, n - 128),
    related: () => c.related(id),
  }
  for (const [key, f] of Object.entries(run)) {
    const ms = []
    for (let i = 0; i < 35; i++) {
      const start = performance.now()
      await f()
      if (i >= 5) ms.push(performance.now() - start)
    }
    ms.sort((a, b) => a - b)
    result.latencyMs[key] = { p50: +ms[14].toFixed(2), p95: +ms[28].toFixed(2) }
  }
  console.log(result)
  writeFileSync(join('output', 'qa', 'scale-' + n + '.json'), JSON.stringify({ ...result, plans }, null, 2))
} finally {
  await c.store.close()
}
