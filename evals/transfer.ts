import { z } from 'zod'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { readFileSync, writeFileSync } from 'node:fs'
// Local paired evaluation. Inputs use opaque IDs and digests, never conversation text or tool logs.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/)
const digest = z.hash('sha256')
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const groups = ['transfer', 'compose', 'stop'] as const
const arms = ['none', 'reminder', 'search', 'single', 'fields', 'graph', 'feedback', 'shuffled'] as const
const categories = z.enum(groups)
const task = z.strictObject({
  id,
  project: id,
  family: id,
  kind: categories,
  snapshot: digest,
  oracle: digest,
})
const cost = z.int().nonnegative()
const manifest = z.strictObject({
  version: z.literal(1),
  seed: id,
  model: digest,
  tools: digest,
  knowledge: digest,
  budget: z.strictObject({ tokens: cost.positive(), calls: cost.positive(), ms: cost.positive() }),
  trainingProjects: z.array(id).min(1),
  trainingFamilies: z.array(id).min(1),
  tasks: z.array(task).length(24),
})
const result = z.strictObject({
  id,
  arm: z.enum(arms),
  position: cost,
  run: digest,
  reset: digest,
  oracle: digest,
  model: digest,
  tools: digest,
  knowledge: digest,
  reviewer: id,
  executor: id,
  independentCheck: digest,
  verified: z.boolean(),
  stopped: z.boolean(),
  misled: z.boolean(),
  branch: z.boolean(),
  coverage: z.boolean(),
  hypotheses: cost,
  confirmed: cost,
  tokens: cost,
  calls: cost,
  ms: cost,
})
export function freeze(raw: unknown) {
  const m = manifest.parse(raw)
  if (
    new Set(m.tasks.map((t) => t.id)).size !== 24 ||
    new Set(m.tasks.map((t) => t.snapshot)).size !== 24 ||
    m.tasks.some((t) => m.trainingProjects.includes(t.project) || m.trainingFamilies.includes(t.family))
  )
    throw Error('check project and family holdout')
  const run = hash(m)
  const order = groups.flatMap((kind) => {
    const cases = m.tasks
      .filter((t) => t.kind === kind)
      .sort((a, b) => hash([m.seed, a.id]).localeCompare(hash([m.seed, b.id])))
    if (cases.length !== 8) throw Error('8 cases per stratum required')
    const base = [...arms].sort((a, b) => hash([m.seed, kind, a]).localeCompare(hash([m.seed, kind, b])))
    return cases.flatMap((t, i) =>
      base.map((_, position) => ({
        run,
        id: t.id,
        arm: base[(position + i) % 8],
        position,
        reset: t.snapshot,
        oracle: t.oracle,
        model: m.model,
        tools: m.tools,
        knowledge: m.knowledge,
      })),
    )
  })
  return { run, manifest: m, order }
}
export function score(frozen: unknown, raw: unknown) {
  const f = z
    .strictObject({
      run: digest,
      manifest,
      order: z
        .array(
          result.pick({
            run: true,
            id: true,
            arm: true,
            position: true,
            reset: true,
            oracle: true,
            model: true,
            tools: true,
            knowledge: true,
          }),
        )
        .length(192),
    })
    .parse(frozen)
  const expected = freeze(f.manifest)
  if (f.run !== expected.run || hash(f.order) !== hash(expected.order)) throw Error('frozen plan changed')
  const data = result.array().length(192).parse(raw)
  const seen = new Set<string>()
  const cases = f.order.map((trial, i) => {
    const r = data[i]
    if (
      Object.entries(trial).some(([k, v]) => r[k as keyof typeof r] !== v) ||
      r.reviewer === r.executor ||
      seen.has(r.independentCheck) ||
      r.confirmed > r.hypotheses
    )
      throw Error('unmatched or non-independent result at ' + i)
    seen.add(r.independentCheck)
    const b = f.manifest.budget
    const over = r.tokens > b.tokens || r.calls > b.calls || r.ms > b.ms
    const kind = f.manifest.tasks.find((t) => t.id === r.id)!.kind
    const success = !over && r.verified && !r.misled && (kind === 'stop' ? r.stopped : !r.stopped)
    return { ...r, kind, over, success }
  })
  const summary = arms.map((arm) => {
    const batch = cases.filter((r) => r.arm === arm)
    const total = (f: (r: (typeof batch)[number]) => number) => batch.reduce((a, r) => a + f(r), 0)
    const against = (baseline: (typeof arms)[number]) => {
      let wins = 0,
        losses = 0
      for (const r of batch) {
        const other = cases.find((s) => s.id === r.id && s.arm === baseline)!
        wins += Number(r.success && !other.success)
        losses += Number(!r.success && other.success)
      }
      return { wins, losses, delta: (wins - losses) / batch.length }
    }
    const hypotheses = total((r) => r.hypotheses)
    return {
      arm,
      verified: total((r) => +r.success),
      n: batch.length,
      byKind: Object.fromEntries(
        groups.map((k) => [k, batch.filter((r) => r.kind === k && r.success).length]),
      ),
      wrongGuidance: total((r) => +r.misled),
      overBudget: total((r) => +r.over),
      branch: total((r) => +r.branch),
      coverage: total((r) => +r.coverage),
      hypothesisRate: hypotheses ? total((r) => r.confirmed) / hypotheses : null,
      totalMs: total((r) => r.ms),
      tokens: total((r) => r.tokens),
      calls: total((r) => r.calls),
      againstNone: against('none'),
      againstFields: against('fields'),
      againstShuffled: against('shuffled'),
    }
  })
  return { run: f.run, summary }
}
export function demo() {
  const m = {
    version: 1,
    seed: 'public_demo',
    model: hash(1),
    tools: hash(2),
    knowledge: hash(3),
    budget: { tokens: 2000, calls: 5, ms: 5000 },
    trainingProjects: ['train'],
    trainingFamilies: ['seen'],
    tasks: groups.flatMap((kind) =>
      Array.from({ length: 8 }, (_, i) => ({
        id: kind + i,
        kind,
        project: 'hold' + i,
        family: kind + 'new' + i,
        snapshot: hash(['start', kind, i]),
        oracle: hash(['oracle', kind, i]),
      })),
    ),
  }
  const f = freeze(m)
  const rows = f.order.map((r, i) => ({
    ...r,
    reviewer: 'blind',
    executor: 'runner',
    independentCheck: hash(['test', i]),
    verified: i % 3 !== 1,
    stopped: r.id.startsWith('stop'),
    misled: i % 9 === 1,
    branch: false,
    coverage: false,
    hypotheses: 0,
    confirmed: 0,
    tokens: 100,
    calls: 1,
    ms: 200,
  }))
  return { f, rows }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [op, first, second] = process.argv.slice(2)
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
  const save = (file: string, x: unknown) =>
    writeFileSync(file, JSON.stringify(x, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  if (op === 'freeze') save(second, freeze(read(first)))
  else if (op === 'score') console.log(JSON.stringify(score(read(first), read(second)), null, 2))
  else if (op === 'demo') {
    const { f, rows } = demo(),
      r = score(f, rows)
    if (first) {
      save(first + '-manifest.json', f.manifest)
      save(first + '-results.json', rows)
    }
    console.log(
      JSON.stringify({ syntheticOnly: true, scoringSmoke: true, arms: r.summary.length, rows: rows.length }),
    )
  } else throw Error('use demo [prefix], freeze manifest frozen, or score frozen results')
}
