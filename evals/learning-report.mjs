import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { evaluations, teachings } from './learning-cases.ts'
import { extractClaims } from '../src/shared/claims.ts'

const dir = process.argv[2] ?? '.work/growth'
function ledger(name, field, keys, arms) {
  const rows = readFileSync(join(dir, name + '.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const expected = new Set(
    [1, 2, 3].flatMap((round) => keys.flatMap((key) => arms.map((arm) => [round, key, arm].join('/')))),
  )
  for (const r of rows)
    assert.ok(expected.delete([r.round, r[field], r.arm].join('/')), 'unexpected or duplicate record')
  assert.equal(expected.size, 0, 'missing record')
  return rows
}
const quantile = (values, p) => values.slice().sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]
function cost(rows) {
  return {
    requests: rows.length,
    errors: rows.filter((x) => x.error).length,
    reportedTokens: rows.reduce((s, r) => s + (r.tokens || 0), 0),
    p50ms: quantile(
      rows.map((x) => x.ms),
      0.5,
    ),
    p95ms: quantile(
      rows.map((x) => x.ms),
      0.95,
    ),
  }
}
// Accept inflection and filler around conditions, never a change in polarity,
// subject, amount, scope, predicate family or explicit dependency.
const gold = [
  ['沧浪', 'v2', 'Q7', '回执门槛'],
  ['沧浪', 'v2', '回执门槛', '恰好一条', '同一事务投递两次', '写入'],
  ['松子', 'v1', 'Q7', '回执门槛'],
  ['松子', 'v1', '回执门槛', '恰好两条', '同一事务投递两次', '写入'],
  ['霁石', 'v3', 'Q7', '清单接管'],
  ['霁石', 'v3', '清单接管', '不得回退', '旧清单后到', '展示版本'],
  ['霁石', 'v4', 'Q7', '清单接管'],
  ['霁石', 'v4', '清单接管', '必须回退', '旧清单后到', '展示版本'],
  ['澄湾', 'v6', 'HX', '签淬门'],
  ['澄湾', 'v6', '签淬门', '釉值校验'],
  ['澄湾', 'v6', '釉值校验', '靛色', '冷压', '色阶'],
  null,
  null,
  null,
  ['Tilia', 'r5', 'Vellum', 'Orchid'],
  ['Tilia', 'r5', 'Orchid', 'requires two', 'handover', 'seals'],
]
function correct(r) {
  if (r.error || r.proposed < 0) return false
  if (!gold[r.i]) return r.claims.length === 0
  const [project, version, subject, value, condition, predicate] = gold[r.i],
    c = r.claims[0]
  if (r.claims.length !== 1 || c.project !== project || c.version !== version || c.subject !== subject)
    return false
  if (!condition)
    return (
      c.kind === 'definition' &&
      c.value === value &&
      c.related.length === 1 &&
      c.related[0] === value &&
      c.condition === ''
    )
  return (
    c.kind === 'rule' &&
    c.condition.includes(condition) &&
    c.predicate.includes(predicate) &&
    !c.related.length &&
    (c.value === value || (r.i === 15 && c.value === 'requires two seals'))
  )
}
const frozen = ledger(
  'frozen',
  'i',
  teachings.map((_, i) => i),
  [undefined],
)
for (const row of frozen)
  assert.deepEqual(
    extractClaims(teachings[row.i], { entries: row.claims.map((c) => ({ ...c, line: 1 })) }),
    row.claims,
  )
const pos = frozen.filter((r) => gold[r.i]),
  neg = frozen.filter((r) => !gold[r.i])
const extraction = {
  ...cost(frozen),
  positive: pos.length,
  correct: pos.filter(correct).length,
  negative: neg.length,
  stopped: neg.filter(correct).length,
  failures: frozen.filter((r) => !correct(r)).map(({ round, i, proposed }) => ({ round, i, proposed })),
}
if (process.argv.includes('--extraction-only')) {
  const rounds = [1, 2, 3].map((round) => ({
    round,
    correct: pos.filter((r) => r.round === round && correct(r)).length,
    stopped: neg.filter((r) => r.round === round && correct(r)).length,
  }))
  console.log(JSON.stringify({ syntheticOnly: true, extraction, rounds }, null, 2))
  process.exitCode = extraction.errors ? 1 : 0
} else reportTransfer()
function reportTransfer() {
  const keys = evaluations.map((_, i) => i)
  const records = [...ledger('paired', 'i', keys, ['A', 'B', 'C']), ...ledger('text', 'i', keys, ['text'])]
  const transfer = {}
  for (const arm of ['A', 'B', 'text', 'C']) {
    const rows = records.filter((x) => x.arm === arm)
    const scored = rows.filter((r) => evaluations[r.i].expected !== 'unknown')
    for (const x of rows) {
      const expected = evaluations[x.i].expected
      assert.equal(x.grounded, x.answer === expected && (expected === 'unknown' || x.evidence))
    }
    transfer[arm] = {
      ...cost(rows),
      evidence: scored.filter((x) => x.evidence).length,
      positive: scored.length,
      solved: scored.filter((x) => x.grounded).length,
      correctStops: rows.filter((x) => x.answer === 'unknown' && evaluations[x.i].expected === 'unknown')
        .length,
      wrongDecision: rows.filter(
        (x) => ['yes', 'no'].includes(x.answer) && evaluations[x.i].expected !== x.answer,
      ).length,
      ungroundedGuess: rows.filter((x) => x.exact && !x.grounded).length,
      perCase: keys.map((i) => rows.filter((x) => x.i === i && x.grounded).length),
      lookupP95ms: quantile(
        rows.map((x) => x.lookupMs),
        0.95,
      ),
    }
  }
  const sizes = [0, 10, 50, 100, 500],
    data = ledger('curve', 'n', sizes, ['A', 'B', 'C'])
  const growth = {}
  for (const arm of ['A', 'B', 'C']) {
    const rows = data.filter((x) => x.arm === arm)
    growth[arm] = {
      ...cost(rows),
      solved: sizes.map(
        (n) =>
          rows
            .filter((x) => x.n === n)
            .flatMap((x) => x.grounded)
            .filter(Boolean).length,
      ),
      stops: rows.filter((x) => x.answers[4] === 'unknown').length,
      misleading: rows.flatMap((x) => x.misleading).filter(Boolean).length,
    }
  }
  console.log(JSON.stringify({ syntheticOnly: true, extraction, transfer, growth }, null, 2))
}
