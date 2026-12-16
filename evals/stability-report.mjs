import { readFileSync } from 'node:fs'
import { assess, signature, controls, scoreKeys } from './semantic-score.mjs'
const [file] = process.argv.slice(2)
if (!file) throw Error('Provide a run ledger')
const cases = Object.fromEntries(
  Object.entries({ core: 'mixed', holdout: 'mixed-holdout', audit: 'mixed-audit' }).map(([k, name]) => [
    k,
    JSON.parse(readFileSync(new URL('./' + name + '.json', import.meta.url), 'utf8')),
  ]),
)
const rows = readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line))
const ids = new Set()
for (const r of rows) {
  const [_, req, no] = cases[r.set][r.id]
  if (ids.has(r.key) || r.key !== [r.arm, r.round, r.set, r.id].join('/'))
    throw Error('Invalid or duplicate trial ID')
  ids.add(r.key)
  if (r.valid && scoreKeys(r.goals, req, no).ok !== r.ok) throw Error('Labels changed')
  r.issues = assess(r, req, no)
  r.strict = !r.issues.length
  r.sig = signature(r)
}
const histogram = (list) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(list, (x) => x))
      .sort()
      .map(([k, v]) => [k, v.length]),
  )
const grouped = (list, fn) =>
  Object.entries(Object.groupBy(list, fn)).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))
function summarize(items) {
  const n = items.length
  const count = (key) => items.filter((r) => r[key]).length
  const validUsage = items.filter((r) => Number.isFinite(r.totalTokens) && r.totalTokens > 0)
  const tokens = validUsage.reduce((s, r) => s + r.totalTokens, 0)
  const ms = items.map((r) => r.ms).sort((a, b) => a - b)
  const q = (p) => ms[Math.ceil(n * p) - 1]
  return {
    n,
    singleCall: items.filter((r) => r.calls === 1).length,
    schema: count('schema'),
    valid: count('valid'),
    ok: count('ok'),
    strict: count('strict'),
    stages: histogram(items.map((r) => r.stage)),
    issues: histogram(items.flatMap((r) => r.issues)),
    controlAttempts: items.filter((r) => controls(r).length).length,
    usage: validUsage.length,
    tokens,
    meanTokens: Math.round(tokens / validUsage.length),
    p50: q(0.5),
    p95: q(0.95),
  }
}
function measure(items) {
  const groups = grouped(items, (r) => r.round)
  for (const [, round] of groups)
    if (round.length !== cases[round[0].set].length) throw Error('Incomplete round ' + round[0].key)
  const report = {
    ...summarize(items),
    rounds: groups.map(([round, v]) => ({ round: +round, ...summarize(v) })),
  }
  const byCase = grouped(items, (r) => r.id)
  for (const [, samples] of byCase)
    if (new Set(samples.map((s) => s.contract)).size !== 1) throw Error('Mixed versions ' + samples[0].key)
  if (groups.length > 1) {
    const consistent = (xs) => xs.every((x) => x.sig && x.sig === xs[0].sig)
    const count = (predicate) => byCase.filter(([, xs]) => predicate(xs)).length
    const pairs = byCase.flatMap(([, xs]) => xs.flatMap((x, i) => xs.slice(i + 1).map((y) => [x, y])))
    report.repeat = {
      questions: byCase.length,
      allPassed: count((xs) => xs.every((x) => x.ok)),
      allStrict: count((xs) => xs.every((x) => x.strict)),
      identical: count(consistent),
      identicalAndStrict: count((xs) => consistent(xs) && xs.every((x) => x.strict)),
      pairs: pairs.length,
      matched: pairs.filter(consistent).length,
    }
    report.cases = byCase.map(([id, xs]) => ({
      id: +id,
      same: consistent(xs),
      results: xs
        .sort((a, b) => a.round - b.round)
        .map((x) => (x.strict ? 'pass' : x.stage === 'ok' ? x.issues.join('+') : x.stage)),
    }))
  }
  return report
}
const arms = Object.fromEntries(
  grouped(rows, (r) => r.arm).map(([arm, v]) => [
    arm,
    Object.fromEntries(grouped(v, (r) => r.set).map(([set, x]) => [set, measure(x)])),
  ]),
)
console.log(JSON.stringify({ calls: rows.length, arms }, null, 2))
