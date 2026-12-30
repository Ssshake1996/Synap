// Synthetic extraction -> isolated service -> unseen, independently scored tasks.
import { open } from './implicit-dsh.mjs'
import { round } from './implicit-live.mjs'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
if (!process.argv.includes('--synthetic-only') || !process.env.SYNAP_EVAL_DIR || !process.env.SYNAP_DSH_BIN)
  throw Error('Explicit opt-in required')
const dir = resolve(process.env.SYNAP_EVAL_DIR)
mkdirSync(dir, { recursive: true })
const p = await open(process.env.SYNAP_DSH_BIN)
try {
  for (let i = 0; i < 3; i++) {
    const f = join(dir, 'compose-' + i + '.json')
    if (existsSync(f)) continue
    const r = await round(p, i)
    writeFileSync(f, JSON.stringify(r, null, 2))
    console.log(
      i + 1,
      r.cases.filter((x) => x.ready).length,
      'ready',
      r.links ?? 0,
      'steps',
      r.aligned,
      Object.entries(r.outcomes).map(([arm, v]) => [arm, v.ready, v.checks.filter((x) => x.correct).length]),
    )
  }
} finally {
  await p.close()
}
