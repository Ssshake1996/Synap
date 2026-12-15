// Fixed, local Node test. The harness spawns this file, never a fixture-supplied command.
import { test } from 'node:test'
import assert from 'node:assert/strict'
const treatment = process.env.SYNAP_EXAMPLE_ARM === 'B'
const link = process.env.SYNAP_EXAMPLE_LINK
test('independent acceptance', () => {
  // Deterministic virtual clock. A prior job and an idle wait both advance it by 80.
  const read = (age) => ({ elapsed: age > 60 ? 120 : 5, source: 2, cached: age > 60 ? 1 : 2 })
  if (link === 'timing') {
    const inputs = [read(0), read(80), read(80)]
    // The baseline only has ordering. The treatment measures against a fixed budget.
    const flags = inputs.map((v) => (treatment ? v.elapsed > 100 : false))
    assert.deepEqual(flags, [false, true, true])
  } else {
    assert.equal(link, 'readback')
    const sample = read(80)
    const seen = treatment && sample.source !== sample.cached ? sample.source : sample.cached
    assert.equal(seen, 2)
  }
})
test('fresh control', () => assert.equal(2, 2))
