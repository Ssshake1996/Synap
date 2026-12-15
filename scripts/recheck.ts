import { Catalog } from '../src/server/catalog.js'
import { writeFileSync } from 'node:fs'
if (!/^scale-[a-zA-Z0-9]+$/.test(process.argv[2])) throw Error('Choose a generated scale fixture')
const db = await Catalog.open('.work/' + process.argv[2])
const q = db.store.read
try {
  const [r] = await q("select id,features::text vec,topic from methods where id=md5('40')::uuid")
  const plan = (
    await q(
      "EXPLAIN (ANALYZE,BUFFERS) SELECT id,rev AS revision,card AS method FROM methods WHERE topic=$1 AND state='active' AND id<>$2 ORDER BY features <=> $3::vector LIMIT 6",
      [r.topic, r.id, r.vec],
    )
  ).map((x) => x['QUERY PLAN'])
  const n = Number((await q('select count(*) n from methods'))[0].n)
  const times = []
  let count = 0
  for (let i = 0; i < 35; i++) {
    const t = performance.now()
    const v = await db.related(r.id)
    count = v.alternatives.length
    if (i >= 5) times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  const output = { n, returned: count, p50: times[14], p95: times[28], plan }
  console.log(output)
  writeFileSync('output/qa/related-' + n + '.json', JSON.stringify(output, null, 2))
} finally {
  await db.store.close()
}
