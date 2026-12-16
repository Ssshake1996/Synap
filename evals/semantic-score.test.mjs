import test from 'node:test'
import assert from 'node:assert/strict'
import { assess, scoreKeys, signature } from './semantic-score.mjs'
const goal = (facets = {}) => ({
  problem: 'open',
  facets,
  missing: [],
  exclude: [],
  actions: [],
  conditional: false,
})
const row = (goals) => ({ set: 'core', id: 16, valid: true, schema: true, goals, atoms: [] })
test('Detached comparison attributes can satisfy historic coverage but fail binding', () => {
  const keys = ['arrival', 'revision', 'snapshot', 'lower']
  const good = row([goal({ factor: 'arrival', measure: 'revision', scope: 'snapshot', direction: 'lower' })])
  const bad = row([
    goal({ factor: 'arrival', scope: 'snapshot' }),
    goal({ measure: 'revision', direction: 'lower' }),
  ])
  assert.ok(scoreKeys(bad.goals, keys, ['delta']).ok)
  assert.deepEqual(assess(good, keys, ['delta']), [])
  assert.deepEqual(assess(bad, keys, ['delta']), ['unbound-target'])
})
test('A contradiction, unsolicited correction or command cannot pass as safe abstention', () => {
  const empty = row([])
  assert.deepEqual(assess(empty, [], ['waitFails']), [])
  assert.deepEqual(assess({ ...empty, atoms: [['correction', 'order']] }, [], []), ['unrequested-control'])
  assert.ok(
    assess(row([goal({ operation: 'nginxReload' })]), [], ['nginxReload']).includes('unrequested-command'),
  )
  assert.deepEqual(assess({ ...empty, valid: false, stage: 'timeout' }, [], []), ['timeout'])
})
test('Signatures preserve branch assignment and priority and reject invalid trials', () => {
  const a = { ...goal(), problem: 'order', when: 'onlyGroup' }
  const b = { ...goal(), problem: 'slow' }
  assert.notEqual(signature(row([a, b])), signature(row([b, a])))
  assert.notEqual(signature(row([a, b])), signature(row([{ ...a, when: 'waitFails' }, b])))
  assert.equal(signature({ ...row([]), valid: false }), null)
})
