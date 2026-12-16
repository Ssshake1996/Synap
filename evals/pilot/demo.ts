import { readFileSync } from 'node:fs'
import { events, fixtures, offline } from '../../examples/replay.js'
import { replay, counts } from './replay.js'
import { label, summary } from './score.js'

// Synthetic, public, offline. The deterministic adapter never sees the answer key.
export async function demo() {
  const gold = JSON.parse(readFileSync(new URL('../expected.json', import.meta.url), 'utf8'))
  const rows = []
  let privateExcluded = 0
  for (const [i, f] of fixtures.entries()) {
    if (f.private) {
      privateExcluded++
      continue
    }
    const data = events(f)
    const run = await replay(data, offline)
    const expected = gold[f.id]
    const refs = data.filter((e) => e.type === 'tool/result').map((e) => e.seq)
    const opportunities = expected
      ? [
          {
            layer: 'recovery',
            refs,
            method: { problem: expected[0], recovery: { ineffective: expected[1], correction: expected[2] } },
          },
        ]
      : []
    const l = label.parse({ id: 'S' + i, decision: 'rated', opportunities })
    const verdicts = run.windows.filter((w) => w.method).map(() => 'supported' as const)
    rows.push({ label: l, run, verdicts })
  }
  const metrics = summary(rows).recovery
  const stats = counts(rows.map((x) => x.run))
  const passed =
    metrics.TP === fixtures.filter((f) => gold[f.id]).length &&
    !metrics.FP &&
    !metrics.FN &&
    !stats.deferred &&
    stats.counterfactuals.tried > 0 &&
    stats.counterfactuals.rejected === stats.counterfactuals.tried
  return {
    syntheticOnly: true,
    passed,
    privateExcluded,
    sessions: rows.length,
    metrics,
    counterfactuals: stats.counterfactuals,
  }
}
