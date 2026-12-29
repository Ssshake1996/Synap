// Public synthetic turns only. Answers stay in the chosen disposable working directory.
import { readFileSync } from 'node:fs'
import { run, turn } from './discovery-live.mjs'
import { digest } from '../src/client/digest.ts'
export const heldOut = process.argv.includes('--challenge')
export const cases = JSON.parse(
  readFileSync(new URL(heldOut ? './concept-held.json' : './concept-cases.json', import.meta.url)),
)
if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes('--synthetic-only') || !process.env.SYNAP_DSH_BIN || !process.env.SYNAP_EVAL_DIR)
    throw Error('Synthetic-only opt-in, DSH and output directory required')
  const baseline = process.argv.includes('--baseline')
  if (baseline && heldOut) throw Error('Use the original set for baseline')
  if (
    baseline &&
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version !== '1.2.0-rc.8'
  )
    throw Error('Baseline requires RC8')
  const plan = []
  for (let i = 0; i < (baseline ? 1 : 3); i++)
    for (const c of cases)
      plan.push({ id: c.id, arm: heldOut ? 'blind' : baseline ? 'rc8' : 'rc9', i, d: digest(turn(c)) })
  await run(plan, process.env.SYNAP_EVAL_DIR)
}
