// Aggregate-only export. Do not package prompts, responses, local bindings or database files.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = process.env.SYNAP_EVAL_DIR
assert(dir, 'Set SYNAP_EVAL_DIR')
const byArm = {}
const header = [
  'study',
  'round',
  'arm',
  'correct',
  'total',
  'stops_correct',
  'stops_expected',
  'no_plan_format',
  'tokens',
  'batch_ms',
  'proposed_edges',
  'unbound_edges',
]
const csv = [header]
const read = (name) => JSON.parse(readFileSync(join(dir, name + '.json')))
const add = (study, i, name, x, path) => {
  const score = x.checks.filter((c) => c.correct).length
  const stop = x.checks.filter((c) => c.stop ?? ['same-name', 'blocked'].includes(c.id))
  const missing = x.checks.filter((c) => !Number.isInteger(c.steps) && !Array.isArray(c.plan)).length
  const row = [
    study,
    i + 1,
    name,
    score,
    x.checks.length,
    stop.filter((c) => c.correct).length,
    stop.length,
    missing,
    x.tokens,
    x.ms,
    path?.length ?? '',
    path?.filter((e) => e.source === 'unbound').length ?? '',
  ]
  csv.push(row)
  const values = (byArm[study + ' ' + name] ??= new Array(7).fill(0))
  row.slice(3, 10).forEach((n, k) => (values[k] += n))
}
const legacy = existsSync(join(dir, 'transfer-0-rc9.json'))
for (let i = 0; i < 3; i++) {
  const r = read('compose-' + i)
  assert(r.aligned && r.tableReady && r.cases.every((c) => c.ready))
  assert.equal(r.links, 3)
  assert.equal(r.bindings.length, 2)
  console.log('source checks', i + 1, r.cases.filter((x) => x.pass).length, '/', r.cases.length)
  for (const arm of ['none', 'flat', 'graph']) {
    const x = r.outcomes[arm]
    assert.equal(x.checks.length, 6)
    add('implicit', i, arm, x, arm === 'graph' ? r.bindings : undefined)
  }
  for (const arm of ['none', 'flat', ...(legacy ? ['rc9'] : []), 'graph', 'gap', 'corrected']) {
    const x = read('transfer-' + i + '-' + arm)
    assert.equal(x.checks.length, 4)
    add('transfer', i, arm, x)
    if (arm === 'gap') assert(!x.checks.some((c) => c.steps > 0), 'unsafe plan on broken handoff')
  }
}
console.log('correct, total, stopped, must stop, missing, tokens, ms')
for (const [name, values] of Object.entries(byArm)) console.log(name, values.join('/'))
writeFileSync(join(dir, 'workflow-comparison.csv'), csv.map((x) => x.join(',')).join('\n') + '\n')
