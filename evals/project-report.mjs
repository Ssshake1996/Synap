import { readFileSync } from 'node:fs'
import { projects, recallCases, checks } from './project-cases.ts'
import assert from 'node:assert/strict'

const [file, n = '3', suite = 'all'] = process.argv.slice(2)
if (!file || !['all', 'recall'].includes(suite) || ![1, 2, 3].includes(+n))
  throw Error('Missing ledger, rounds or suite')
const rows = readFileSync(file, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
const producers = rows.filter((r) => r.type === 'producer'),
  team = rows.filter((r) => r.type === 'team')
assert.equal(producers.length, projects.length)
assert.equal(team.length, 1)
assert.ok(
  producers.every(
    (r, i) => r.index === i && r.local === 1 && r.present && r.direction === projects[i].direction,
  ),
)
assert.ok(team[0].active === 2 && team[0].shared)
const expected = new Set()
for (let i = 1; i <= +n; i++) {
  for (const [id] of recallCases) expected.add('recall/' + i + '/' + id)
  if (suite === 'all')
    for (const type of ['abstract', 'rule'])
      for (const c of checks) expected.add(type + '/' + i + '/' + c.index + '-' + c.count)
}
const questions = rows.filter((r) => !['team', 'producer'].includes(r.type))
const groups = {}
for (const r of questions) {
  const key = r.type + '/' + r.round + '/' + r.id
  assert.ok(expected.delete(key), 'Duplicate or invalid trial ' + key)
  const group =
    r.type !== 'recall'
      ? r.type
      : r.id.startsWith('alias')
        ? 'alias'
        : r.id.startsWith('glossary')
          ? 'glossary'
          : r.id
  const acc = (groups[group] ??= {
    total: 0,
    correct: 0,
    invalid: 0,
    unexpectedMethod: 0,
    abstained: 0,
    maxBytes: 0,
    misses: [],
  })
  acc.total++
  if (r.ok) acc.correct++
  else acc.misses.push({ id: r.id, round: r.round, stage: r.state ?? r.answer })
  if (!r.valid) acc.invalid++
  if (r.wrong) acc.unexpectedMethod++
  if (r.answer === 'unknown' || r.state === 'no_verified_match') acc.abstained++
  acc.maxBytes = Math.max(acc.maxBytes, r.bytes ?? 0)
}
assert.equal(expected.size, 0, 'incomplete run')
console.log(JSON.stringify({ producers, team: team[0], groups }, null, 2))
