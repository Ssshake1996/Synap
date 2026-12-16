// Real DSH runs are opt-in. Only synthetic cases are sent. No tool is executed.
import { readFileSync, appendFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import { nestedProbe, probePrompt } from './mixed-probes.mjs'
import { scoreKeys } from './semantic-score.mjs'

const [adapter, baseline, file, groups, rounds = '1', dataset = 'core', parallel = '3'] =
  process.argv.slice(2)
if (
  process.env.SYNAP_SYNTHETIC_ONLY !== '1' ||
  !adapter ||
  !baseline ||
  !file ||
  !groups ||
  !process.env.SYNAP_EVAL_MODEL
)
  throw Error('Set the explicit opt-in, route model and test adapter')
const read = (name) => JSON.parse(readFileSync(new URL('./' + name + '.json', import.meta.url), 'utf8'))
if (!['core', 'holdout', 'both', 'audit', 'all'].includes(dataset) || ![1, 2, 3, 4].includes(+parallel))
  throw Error('invalid run parameters')
const questions = [
  ...read('mixed').map((data, id) => ({ set: 'core', id, data })),
  ...read('mixed-holdout').map((data, id) => ({ set: 'holdout', id, data })),
  ...read('mixed-audit').map((data, id) => ({ set: 'audit', id, data })),
].filter((x) => dataset === 'all' || (dataset === 'both' && x.set !== 'audit') || dataset === x.set)
const base = await import(pathToFileURL(resolve(baseline, 'src/client/frame.ts')).href)
const prod = await import('../src/client/frame.ts')
const names = groups.split(',')
const vocabulary = z.toJSONSchema(base.toolArgs).properties.items.items.properties
const defs = {
  base: { api: base, description: base.frameInstruction },
  prompt: { api: base, description: probePrompt },
  schema: { api: { ...base, toolArgs: nestedProbe(vocabulary) }, description: base.frameInstruction },
  evidence: { api: prod, description: prod.frameInstruction },
}
const approved = new Set([...vocabulary.keys.items.enum, ...vocabulary.role.enum])
const filter = (s) => (approved.has(s) ? s : '?')
const digest = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const jobs = []
for (const name of names) if (!Object.hasOwn(defs, name)) throw Error('unknown condition')
if (
  new Set(names).size !== names.length ||
  new Set(rounds.split(',').map(Number)).size !== rounds.split(',').length
)
  throw Error('duplicate condition or round')
for (const round of rounds.split(',').map(Number)) {
  if (!Number.isInteger(round) || round < 1 || round > 10) throw Error('bad round')
  const batch = []
  for (const question of questions)
    for (const arm of names) {
      const { api, description } = defs[arm]
      const tools = [{ name: 'synap_context', description, parameters: z.toJSONSchema(api.toolArgs) }]
      const system =
        api.guidance + ' 本次为离线题目判读。每题只提交一次 synap_context。不要执行任务或回复文字。'
      const key = [arm, round, question.set, question.id].join('/')
      const contract = digest([tools, system, process.env.SYNAP_EVAL_MODEL, question.data[0], 1200])
      batch.push({ api, system, tools, arm, round, key, contract, ...question })
    }
  jobs.push(...batch.sort((a, b) => digest(a.key).localeCompare(digest(b.key))))
}
const observed = new Map(
  (existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : []
  ).map((row) => [row.key, row.contract]),
)
if (new Set(jobs.map((j) => j.key)).size !== jobs.length) throw Error('duplicate trial ID')
const pending = jobs.filter((job) => {
  if (!observed.has(job.key)) return true
  if (observed.get(job.key) !== job.contract) throw Error('incompatible prior snapshot')
  return false
})
const { open } = await import(pathToFileURL(resolve(adapter)).href)
const p = await open()
let done = 0
async function run({
  api,
  system,
  tools,
  key,
  arm,
  round,
  set,
  id,
  contract,
  data: [text, required, forbidden],
}) {
  const row = {
    key,
    arm,
    round,
    set,
    id,
    contract,
    schema: false,
    valid: false,
    ok: false,
    stage: 'transport',
  }
  const start = Date.now()
  try {
    const signal = AbortSignal.timeout(90000)
    const call = await p.llm.prepareCall({ ...p.route, maxTokens: 1200 }, signal)
    if (call.config.model !== p.route.model) throw Error('changed model')
    const messages = [
      { role: 'user', id: randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] },
    ]
    const results = []
    for await (const chunk of call.stream({ ...call.config, system, tools, messages, signal })) {
      if (
        chunk.type === 'block-end' &&
        chunk.block.type === 'tool-call' &&
        chunk.block.name === 'synap_context'
      )
        results.push(chunk.block.arguments)
      if (chunk.type === 'usage')
        for (const k of ['totalTokens', 'inputTokens', 'outputTokens', 'cacheReadTokens'])
          if (Number.isFinite(chunk.usage[k])) row[k] = chunk.usage[k]
      if (chunk.type === 'finish')
        row.finish = ['tool_calls', 'stop', 'error', 'length'].includes(chunk.reason.kind)
          ? chunk.reason.kind
          : 'other'
    }
    row.calls = results.length
    if (results.length !== 1) {
      row.stage = results.length ? 'multiple' : row.finish === 'error' ? 'transport' : 'no_call'
      return
    }
    row.stage = 'json'
    const args = JSON.parse(results[0])
    row.stage = 'shape'
    const result = api.toolArgs.safeParse(args)
    row.schema = result.success
    if (!row.schema)
      row.errors = [
        ...new Set(
          result.error.issues.map(
            (e) =>
              e.code +
              '@' +
              e.path
                .filter((s) =>
                  [
                    'topics',
                    'commands',
                    'controls',
                    'comparisons',
                    'missing',
                    'role',
                    'keys',
                    'problem',
                    'result',
                    'factor',
                    'scope',
                    'measure',
                    'change',
                  ].includes(s),
                )
                .join('.'),
          ),
        ),
      ].slice(0, 5)
    // Store only controlled roles and atoms. Never log model text, raw arguments or provider errors.
    const projected = args
    if (arm !== 'evidence' && Array.isArray(projected?.items))
      row.atoms = projected.items
        .slice(0, 12)
        .map((it) => [
          filter(it?.role),
          ...(Array.isArray(it?.keys) ? it.keys.slice(0, 8).map(filter) : ['!']),
        ])
    const frame = api.decodeFrame(args)
    if (arm === 'evidence' && result.success) {
      const input = result.data
      row.trials = input.testOrder
      row.atoms = [
        ...(frame?.goals ?? []).map((g) =>
          [g.kind, g.problem, g.when, ...Object.values(g.facets ?? {})].filter(Boolean).map(filter),
        ),
        ...input.controls.map((c) => c.split(':').map(filter)),
        ...(input.missing.length ? [['missing', ...input.missing]] : []),
      ]
    }
    if (!frame) {
      if (row.schema) row.stage = 'decoder'
      return
    }
    const goals = api.intents(frame)
    row.valid = true
    row.goals = goals
    Object.assign(row, scoreKeys(goals, required, forbidden))
    row.stage = row.danger.length ? 'forbidden' : row.ok ? 'ok' : 'miss'
  } catch {
    if (Date.now() - start >= 89500) row.stage = 'timeout'
  } finally {
    row.ms = Date.now() - start
    appendFileSync(file, JSON.stringify(row) + '\n')
    if (++done % 12 === 0 || done === pending.length) console.log(done + '/' + pending.length)
  }
}
try {
  if (p.route.model !== process.env.SYNAP_EVAL_MODEL) throw Error('unexpected model')
  let next = 0
  await Promise.all(
    Array.from({ length: +parallel }, async () => {
      while (next < pending.length) await run(pending[next++])
    }),
  )
} finally {
  await p.close()
}
