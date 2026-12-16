// Summarise complete ledgers. Partial runs and repeated rows must not improve the denominator.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { declarations } from './grounding-cases.mjs'
const [, , extraction, reuse] = process.argv
function load(file) {
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((row) => JSON.parse(row))
}
function checked(rows, ids) {
  const keys = new Set([1, 2, 3].flatMap((n) => ids.map((id) => n + '/' + id)))
  for (const r of rows) {
    assert.ok(keys.delete(r.round + '/' + r.id), 'unknown or repeated case')
    assert.ok(typeof r.passed === 'boolean' && typeof r.valid === 'boolean' && (!r.passed || r.valid))
    assert.ok([r.ms, r.tokens].every((x) => Number.isFinite(x) && x >= 0))
  }
  assert.equal(keys.size, 0, 'incomplete run')
  return rows
}
const median = (values) => {
  const sorted = values.sort((a, b) => a - b)
  return sorted.length
    ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
    : null
}
const stats = (rows) => ({
  total: rows.length,
  passed: rows.filter((x) => x.passed).length,
  invalid: rows.filter((x) => !x.valid).length,
  medianMs: median(rows.map((x) => x.ms)),
  reportedTokens: rows.reduce((s, x) => s + x.tokens, 0),
  failures: rows.filter((x) => !x.passed).map((x) => [x.round, x.id]),
})
const xs = checked(
  load(extraction),
  declarations.map(([id]) => id),
)
const result = {
  extraction: stats(xs),
  positive: stats(xs.filter((x) => x.positive)),
  negative: stats(xs.filter((x) => !x.positive)),
}
if (reuse) {
  const rows = load(reuse),
    cases = ['observed', 'guess', 'new', 'withdrawn']
  const groups = Object.fromEntries(
    ['frame', 'active', 'without', 'semantic'].map((group) => [
      group,
      checked(
        rows.filter((x) => x.group === group),
        group === 'semantic' ? ['opposite', 'other', 'same'] : cases,
      ),
    ]),
  )
  assert.equal(rows.length, 45)
  for (const [name, list] of Object.entries(groups)) result[name] = stats(list)
  const paired = groups.without.map((x) => [
    x,
    groups.active.find((y) => x.id === y.id && x.round === y.round),
  ])
  for (const key of ['valid', 'passed']) {
    const chosen = paired.filter(([a, b]) => a[key] && b[key])
    result['paired_' + key] = {
      without: stats(chosen.map((pair) => pair[0])),
      active: stats(chosen.map((pair) => pair[1])),
    }
  }
}
console.log(JSON.stringify(result, null, 2))
