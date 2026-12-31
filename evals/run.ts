import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { fixtures, replay, offline } from '../examples/replay.js'
import { compose } from '../examples/compose.js'
import { fp, type Method } from '../src/shared/method.js'
import type { Extract } from '../src/client/observe.js'

// Ground truth is kept outside the adapter. All absent IDs are negative cases.
const labels: Record<string, [string, string | null, string]> = JSON.parse(
  readFileSync(new URL('./expected.json', import.meta.url), 'utf8'),
)
const discoveryIds = new Set(
  ['discovery-inputs.json', 'discovery-held.json', 'concept-cases.json', 'concept-held.json'].flatMap(
    (name) => {
      const inputs: { id: string }[] = JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'))
      return inputs.map((input) => input.id)
    },
  ),
)
export async function evaluate(extract: Extract = offline) {
  const rows = []
  const published = new Map<string, Method>()
  const unique = new Set<string>()
  const ids = fixtures.map((f) => f.id)
  assert.equal(new Set(ids).size, ids.length)
  assert(
    Object.keys(labels).every(
      (k) =>
        ids.includes(k) ||
        discoveryIds.has(k) ||
        ['wf-sequence', 'wf-temporal', 'wf-composition', 'concept-index', 'concept-merge'].includes(k) ||
        ['casual', 'reordered', 'mixed', 'ellipsis', 'english', 'method', 'alias', 'correction'].some(
          (x) => k === 'talk-' + x,
        ) ||
        ['receipt', 'rollback', 'split', 'alias', 'mixed', 'inspect'].some((name) => k === 'learn-' + name) ||
        [
          'idle-method',
          'idle-hypothesis',
          'idle-test',
          'idle-declaration',
          'open-snapshot',
          'open-date',
          'open-count',
          'scope-unknown',
          'scope-version',
          'free-procedure',
          'split-rule',
          'implicit-gloss',
          'implicit-positions',
          'implicit-trajectory',
          'implicit-chain',
        ].includes(k),
    ),
  )
  for (const f of fixtures) {
    const { inputs, cards, stats } = await replay(f, extract)
    const actual = cards.map((m) => [
      m.problem,
      m.recovery?.ineffective ?? null,
      m.recovery?.correction ?? null,
    ])
    const expected = labels[f.id]
    const exact = JSON.stringify(actual) === JSON.stringify(expected ? [expected] : [])
    const leak = inputs.some((i) =>
      /合成测试对象|对象编号|实际值|预期值|synthetic-object|same-target|[a-f0-9]{64}|"(?:source|binding|started|path|actual|expected)"/.test(
        JSON.stringify(i),
      ),
    )
    rows.push({
      id: f.id,
      positive: !!expected,
      emitted: cards.length,
      calls: inputs.length,
      exact,
      leak,
      deferred: stats.pending,
    })
    if (exact && cards.length) {
      published.set(f.id, cards[0])
      unique.add(fp(cards[0]))
    }
  }
  const ok = rows.filter((r) => r.positive && r.exact).length
  const total = rows.filter((r) => r.positive).length
  const emitted = rows.reduce((s, r) => s + r.emitted, 0)
  const metrics = {
    n: rows.length,
    expected: total,
    exactPositive: ok,
    negativeStops: rows.filter((r) => !r.positive && r.exact).length,
    emitted,
    unique: unique.size,
    precision: emitted ? ok / emitted : null,
    recall: total ? ok / total : null,
    calls: rows.reduce((s, r) => s + r.calls, 0),
    deferred: rows.reduce((s, r) => s + r.deferred, 0),
  }
  const first = published.get('stale-cache')
  const graph = first ? await compose(first) : null
  const passed =
    !!graph &&
    rows.every((r) => r.exact && !r.leak && !r.deferred && r.calls === Number(r.positive)) &&
    fp(first!) === fp(published.get('same-method-new-project')!) &&
    fp(first!) === fp(published.get('zh-cache-control')!)
  return {
    dataset: 'synthetic',
    adapter: extract === offline ? 'offline' : 'provided',
    passed,
    metrics,
    graph,
    rows,
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await evaluate()
  console.log(JSON.stringify(report, null, 2))
  if (!report.passed) process.exitCode = 1
}
