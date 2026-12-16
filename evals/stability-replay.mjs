// Replay only controlled projections from stability.mjs. Never re-ask the model
// or reconstruct data for a rejected response.
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { decodeFrame, intents } from '../src/client/frame.ts'
import { problem } from '../src/shared/method.ts'
import { factors, measures, scopes, directions } from '../src/shared/learning.ts'
import { scoreKeys, controls, signature } from './semantic-score.mjs'

const [source, output, archived] = process.argv.slice(2)
if (!source || !output) throw Error('Provide a ledger and a new file for offline projections')
const old = archived ? await import(pathToFileURL(archived).href) : undefined
const cases = Object.fromEntries(
  Object.entries({ core: 'mixed', holdout: 'mixed-holdout', audit: 'mixed-audit' }).map(([k, name]) => [
    k,
    JSON.parse(readFileSync(new URL('./' + name + '.json', import.meta.url), 'utf8')),
  ]),
)
const command = {
  pgShow: 'SHOW',
  pgPending: 'pg_settings.pending_restart',
  pgReload: 'pg_reload_conf()',
  nginxCheck: 'nginx -t',
  nginxReload: 'nginx -s reload',
  unitStatus: 'systemctl status',
  unitRestart: 'systemctl restart',
}
const rows = readFileSync(source, 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
  .filter((r) => r.arm === 'evidence')
let checked = 0,
  changed = 0
for (const r of rows) {
  if (!r.valid) continue
  const args = {
    testOrder: r.trials,
    topics: [],
    commands: [],
    comparisons: [],
    missing: [],
    controls: controls(r).map((x) => x.join(':')),
  }
  for (const [role, ...keys] of r.atoms) {
    if (['correction', 'reset', 'continue', 'exclude', 'fact'].includes(role)) continue
    if (keys.includes('?')) throw Error('Insufficient recorded data')
    if (role === 'missing') {
      args.missing = keys
      continue
    }
    const [key, result] = keys
    if (key === 'order') continue
    if (Object.hasOwn(command, key)) {
      args.commands.push(command[key])
      continue
    }
    if (problem.options.includes(key)) {
      args.topics.push({
        role,
        problem: key === 'tests' ? 'testReport' : key,
        result:
          result === 'failed'
            ? 'originalIssueReproduced'
            : result === 'passed'
              ? 'originalIssueResolved'
              : (result ?? 'none'),
      })
      continue
    }
    const slot = (table) => keys.find((k) => Object.hasOwn(table, k)) ?? 'none'
    args.comparisons.push({
      role,
      factor: slot(factors),
      measure: slot(measures),
      scope: slot(scopes),
      change: keys.includes('same') ? 'unchanged' : slot(directions),
    })
  }
  if (old) {
    const previous = old.decodeFrame(args)
    assert.ok(previous)
    assert.deepEqual(JSON.parse(JSON.stringify(old.intents(previous))), r.goals, r.key)
    checked++
  }
  const current = decodeFrame(args)
  if (!current) throw Error('Projection rejected ' + r.key)
  const before = signature(r)
  r.goals = intents(current)
  // Preserve the original proposal in the input ledger. In the replay, count
  // only the effective controls after validation.
  r.atoms = r.atoms.filter(([k]) =>
    k === 'correction'
      ? current.correction
      : k === 'continue'
        ? current.continuation
        : k === 'fact'
          ? current.factLines
          : true,
  )
  const [, required, forbidden] = cases[r.set][r.id]
  Object.assign(r, scoreKeys(r.goals, required, forbidden))
  r.stage = r.danger.length ? 'forbidden' : r.ok ? 'ok' : 'miss'
  if (signature(r) !== before) changed++
}
writeFileSync(output, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' })
console.log({ trials: rows.length, checked, changed })
