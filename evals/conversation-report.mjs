// Aggregate the opt-in synthetic ledgers. No model access or disclosure of model text.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { utterances } from './conversation-cases.mjs'
function summarize(group, rows, composition) {
  const positive = rows.filter((r) => (composition ? ['named', 'colloquial'].includes(r.id) : r.positive))
  const negative = rows.filter((r) => !positive.includes(r))
  const success = (list) => list.filter((r) => r.valid && r.passed).length
  const ms = rows.map((r) => r.ms).sort((a, b) => a - b)
  return {
    group,
    rounds: [1, 2, 3].map((round) => success(rows.filter((r) => r.round === round))),
    positive: [success(positive), positive.length],
    stops: [success(negative), negative.length],
    invalid: rows.filter((r) => !r.valid).length,
    calls: rows.reduce((n, r) => n + r.calls, 0),
    tokens: rows.reduce((n, r) => n + r.tokens, 0),
    msMedian: (ms[ms.length / 2] + ms[ms.length / 2 - 1]) / 2,
    ...(composition
      ? { extraneous: negative.filter((r) => r.id === 'unrelated' && r.contains?.length).length }
      : {}),
  }
}
for (const [index, file] of process.argv.slice(2).entries()) {
  const rows = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
  const composition = !!rows[0].group
  const groups = composition ? ['active', 'without'] : [undefined]
  const ids = composition ? ['named', 'colloquial', 'unrelated', 'withdrawn'] : utterances.map(([id]) => id)
  assert.equal(rows.length, groups.length * ids.length * 3)
  for (const g of groups) {
    const subset = rows.filter((r) => r.group === g)
    for (const id of ids)
      for (let i = 1; i <= 3; i++) assert.equal(subset.filter((r) => r.id === id && r.round === i).length, 1)
    console.log(JSON.stringify({ input: index + 1, ...summarize(g ?? 'extraction', subset, composition) }))
  }
}
