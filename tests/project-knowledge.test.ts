import test from 'node:test'
import assert from 'node:assert/strict'
import { projects, glossary } from '../evals/project-cases.js'
import { paired, play, independentRead } from '../examples/open.js'
import { Personal } from '../src/client/local.js'
import { randomUUID } from 'node:crypto'
import { compact } from '../src/client/intent.js'
import { type Plan } from '../src/shared/plan.js'
import { comparisonMethod, methodSchema, fp } from '../src/shared/method.js'

test('Matching test observations must not encode a project-specific business verdict', async () => {
  const cards = []
  for (const [i, p] of projects.entries()) {
    const local = new Personal(':memory:')
    try {
      for (const guard of [false, true]) {
        play(local, 'project-' + guard, 'ABAB', {
          goal: glossary(p),
          dimensions: p.dimensions,
          guard,
          ...(i ? { actual: (arm: 'A' | 'B') => independentRead('count', arm, guard) } : {}),
          change(_, a, b) {
            for (const target of [a, b]) {
              target.target = p.project + '-Q7'
              target.criterion = p.rule
            }
          },
        })
      }
      const projections: string[] = []
      await local.drain(async (input, ...rest) => {
        projections.push(JSON.stringify(input))
        return paired(input, ...rest)
      })
      assert.equal(projections.length, 1)
      assert.doesNotMatch(projections[0], /霁石|沧浪|松子|Q7|恰好|sampleId|local-fixture|synthetic-object/)
      const rows = local.rows('SELECT s,card FROM issues WHERE card IS NOT NULL AND blocked=0')
      assert.equal(rows.length, 1)
      assert.equal(rows[0].s, 'project-false')
      const method = methodSchema.parse(JSON.parse(rows[0].card))
      assert.deepEqual(method.pattern, { ...p.dimensions, direction: p.direction })
      assert.doesNotMatch(rows[0].card, /霁石|沧浪|松子|Q7|恰好/)
      cards.push(method)
    } finally {
      local.close()
    }
  }
  assert.notEqual(fp(cards[0]), fp(cards[1]))
  assert.notEqual(projects[1].rule, projects[2].rule)
  assert.equal(fp(cards[1]), fp(cards[2]))
  assert.deepEqual(cards[1], cards[2])
})

test('Development and test comparisons must both reach the agent inside 600 UTF-8 bytes', () => {
  const plan: Plan = {
    epoch: randomUUID(),
    cursor: 1,
    generation: 1,
    validFor: 30000,
    adviceOnly: true,
    paths: projects.slice(0, 2).map((p) => ({
      reason: 'ready',
      steps: [
        {
          item: {
            id: randomUUID(),
            revision: 1,
            method: methodSchema.parse(comparisonMethod({ ...p.dimensions, direction: p.direction })),
          },
          action: 'compare',
          conditional: false,
          via: 'field',
        },
      ],
    })),
  }
  const [dev, qa] = plan.paths.map((p) => p.steps[0].item.id)
  const a = compact(plan, new Set(), () => false)
  assert.equal(
    a.chosen.size,
    2,
    'two methods requested, received ' + a.chosen.size + ' in ' + Buffer.byteLength(a.text) + ' bytes',
  )
  for (const key of [dev, qa, '不授权', '独立读回', '即停', '不推断根因', '按版本升序回放', '重放相同输入'])
    assert.ok(a.text.includes(key), key)
  assert.ok(Buffer.byteLength(a.text) <= 600)
  const b = compact(plan, new Set(), (s) => s.item.id === dev)
  assert.ok(b.text.includes(qa) && !b.text.includes(dev))
  const c = compact(plan, new Set(a.chosen.keys()), () => false)
  assert.equal(c.text, '')
})
