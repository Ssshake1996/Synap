import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeFrame, intents, toolArgs } from '../src/client/frame.js'
import { contextArgs } from './context.js'
const project = (fields: Record<string, unknown>) => {
  const frame = decodeFrame(contextArgs(fields))
  assert.ok(frame)
  return intents(frame)
}
const active = { role: 'observed', alone: 'pass', afterPredecessor: 'fail', equalWait: 'fail' }
const control = (...keys: string[]) => contextArgs({ controls: keys })
test('Controls have separate typed targets. Repeated and contradictory commands fail closed', () => {
  for (const key of ['exclude:slow', 'fact:1', 'continue:timeout', 'correction:config', 'reset'])
    assert.ok(decodeFrame(control(key)))
  for (const item of [
    control('correction:delta'),
    control('continue:cache'),
    control('fact:waitFails'),
    control('reset:order'),
    control('fact:1:2'),
    control('reset', 'continue:timeout'),
    control('continue:timeout', 'continue:passed'),
    contextArgs({ missing: ['revision'] }),
    contextArgs({ missing: ['order'] }),
  ])
    assert.equal(decodeFrame(item), undefined)
  assert.equal(toolArgs.safeParse(contextArgs({ commands: ['reload now'] })).success, false)
  assert.equal(decodeFrame({ items: [{ role: 'fact', keys: ['1'] }] }), undefined)
})
test('One controlled comparison cannot report mutually exclusive outcomes', () => {
  for (const [alone, afterPredecessor, equalWait, when] of [
    ['pass', 'fail', 'fail', 'waitFails'],
    ['pass', 'fail', 'pass', 'onlyGroup'],
    ['fail', 'fail', 'pass', 'singleFails'],
    ['pass', 'fail', 'unknown', undefined],
    ['unknown', 'unknown', 'pass', undefined],
    ['pass', 'pass', 'fail', undefined],
  ])
    assert.equal(
      project({ testOrder: [{ role: 'observed', alone, afterPredecessor, equalWait }] })[0].when,
      when,
    )
  assert.equal(decodeFrame(contextArgs({ testOrder: [active, { ...active, equalWait: 'pass' }] })), undefined)
  assert.equal(
    decodeFrame(contextArgs({ topics: [{ problem: 'cache', role: 'observed', result: 'waitFails' }] })),
    undefined,
  )
  const [guess] = project({ testOrder: [{ ...active, role: 'hypothesis' }] })
  assert.equal(guess.problem, 'order')
  assert.equal(guess.conditional, true)
  assert.equal(guess.when, undefined)
  const issue = { role: 'observed', problem: 'slow', result: 'timeout' }
  for (const role of ['denied', 'retracted'])
    assert.deepEqual(project({ topics: [issue, { ...issue, role }] }), [])
  assert.equal(project({ topics: [issue, { ...issue, role: 'quoted' }] })[0].when, 'timeout')
})
test('Unknown measurements, direction, speculation and command references remain distinct', () => {
  const item = {
    role: 'observed',
    factor: 'arrival',
    measure: 'revision',
    scope: 'snapshot',
    change: 'lower',
  }
  const [fact] = project({ comparisons: [item] })
  assert.equal(fact.facets?.direction, 'lower')
  for (const role of ['question', 'hypothesis']) {
    const [g] = project({ comparisons: [{ ...item, role }] })
    assert.equal(g.facets?.direction, undefined)
    assert.equal(g.facets?.measure, 'revision')
  }
  for (const [key, v] of [
    ['change', ['higher', 'lower']],
    ['scope', ['snapshot', 'delta']],
    ['measure', '__proto__'],
  ])
    assert.equal(decodeFrame(contextArgs({ comparisons: [{ ...item, [key as string]: v }] })), undefined)
  const missing = project({
    comparisons: [{ ...item, role: 'hypothesis', measure: 'none', scope: 'none', change: 'none' }],
  })[0]
  assert.deepEqual(missing.facets, { factor: 'arrival' })
  assert.deepEqual(missing.missing, [])
  const ops = project({ commands: ['nginx -t', 'systemctl restart'] })
  assert.deepEqual(
    ops.map((g) => g.facets?.operation),
    ['nginxCheck', 'unitRestart'],
  )
  assert.ok(ops.every((g) => !g.when && !g.actions.length))
})
test('Quotations or withdrawn claims alone cannot also request a correction, continuation or local write', () => {
  for (const role of ['quoted', 'retracted', 'denied']) {
    const frame = decodeFrame(
      contextArgs({
        testOrder: [{ ...active, role }],
        controls: ['correction:order', 'continue:targetFailed', 'fact:1', 'exclude:cache'],
      }),
    )
    assert.ok(frame)
    assert.equal(frame.correction, undefined)
    assert.equal(frame.continuation, undefined)
    assert.equal(frame.factLines, undefined)
    assert.deepEqual(frame.exclude, ['cache'])
    assert.deepEqual(intents(frame), [])
  }
  assert.equal(decodeFrame(control('continue:timeout'))?.continuation?.when, 'timeout')
  assert.equal(decodeFrame(control('correction:order'))?.correction, 'order')
})
test('An unmeasured change cannot filter out otherwise relevant comparisons', () => {
  for (const change of ['different', 'higher', 'unchanged']) {
    const [goal] = project({
      comparisons: [{ role: 'observed', factor: 'arrival', scope: 'delta', measure: 'none', change }],
    })
    assert.deepEqual(goal.facets, { factor: 'arrival', scope: 'delta' })
    assert.equal(goal.when, undefined)
  }
})
test('Independent questions retain explicit constraints and use the shared vocabulary', () => {
  const goals = project({
    testOrder: [active],
    topics: [
      { problem: 'slow', role: 'question', result: 'none' },
      { problem: 'cache', role: 'hypothesis', result: 'none' },
    ],
    missing: ['serial'],
  })
  assert.deepEqual(
    goals.map((g) => g.problem),
    ['order', 'slow', 'cache'],
  )
  assert.ok(goals.every((g) => g.missing.includes('serial')))
  assert.equal(goals[0].when, 'waitFails')
  for (const factor of ['session', 'concurrency']) {
    const [g] = project({
      comparisons: [{ role: 'observed', factor, measure: 'duration', scope: 'session', change: 'higher' }],
    })
    assert.deepEqual(g.facets, { factor, measure: 'duration', scope: 'session', direction: 'higher' })
  }
})
