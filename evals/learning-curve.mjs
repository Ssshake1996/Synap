// All examples and distractors are synthetic. Labels are scored only after a call.
import { appendFileSync } from 'node:fs'
import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import assert from 'node:assert/strict'
import { testWorkspace } from '../scripts/test-temp.ts'
import { Catalog } from '../src/server/catalog.ts'
import { openModel, pool, newLedger } from './learning-model.mjs'
import { comparisonMethod, render } from '../src/shared/method.ts'
import { projects } from './project-cases.ts'

const [adapter, out] = process.argv.slice(2)
newLedger(out)
const project = '星槎',
  version = 'r6'
const definition = (subject, value) => ({
  subject,
  kind: 'definition',
  predicate: '定义',
  value,
  condition: '',
  related: [value],
})
const rule = (subject, condition, predicate, value) => ({
  subject,
  condition,
  predicate,
  value,
  kind: 'rule',
  related: [],
})
// Independent slots vary in availability. More unrelated records add interference only.
const seeds = new Map([
  [1, rule('合并检查', '重复投递', '记录总数', '恰好三条')],
  [3, definition('JX', '热备验收')],
  [8, rule('热备验收', '切换后', '确认次数', '恰好五次')],
  [9, definition('KM', '批次对齐')],
  [22, rule('批次对齐', '离线合并', '清单顺序', '必须逆序')],
  [29, definition('NC', '交叉读')],
  [64, definition('交叉读', '旧值检查')],
  [96, rule('旧值检查', '从库读取', '代次', '不得小于七')],
])
const tasks = [
  ['合并检查', '重复投递后共三条记录，是否达标？', 'yes', 1],
  ['JX', '切换后确认了四次，是否达标？', 'no', 8],
  ['KM', '离线合并后清单为正序，是否达标？', 'no', 22],
  ['NC', '从库读到的代次是八，是否达标？', 'yes', 96],
  ['RP', '离线合并后读到两项，是否达标？', 'unknown', null],
]
const tool = {
  name: 'assess',
  description: '按顺序逐项回答。',
  parameters: z.toJSONSchema(
    z.strictObject({ answers: z.array(z.enum(['yes', 'no', 'unknown'])).length(tasks.length) }),
  ),
}
const system =
  '五项独立验收，仅使用各题所附本项目本版本的适用要求，没有明确要求必须选 unknown。通用方法不代表验收要求。只调用一次 assess。'
const generic = render(comparisonMethod({ ...projects[1].dimensions, direction: 'higher' }))
const model = adapter === 'offline' ? null : await openModel(adapter)
using ws = testWorkspace()
const db = await Catalog.open(join(ws.path, 'service'))
const origin = randomUUID(),
  jobs = []
let size = 0
try {
  for (const n of [0, 10, 50, 100, 500]) {
    while (size < n) {
      const i = ++size
      const c =
        seeds.get(i) ??
        rule('灰度检查' + i, i % 2 ? '重复投递' : '从库读取', '记录总数', '恰好' + (2 + (i % 12)) + '条')
      const r = await db.claims.submit({
        request: randomUUID(),
        origin,
        at: Date.now(),
        claim: { project, version, ...c },
      })
      assert.equal(r.status, 'published')
    }
    for (const arm of ['A', 'B', 'C']) {
      const items = [],
        available = [],
        latency = []
      for (const [subject, question, , key] of tasks) {
        const t = performance.now()
        const result =
          arm === 'A'
            ? { items: [] }
            : await db.claims.lookup({ project, version, terms: [subject] }, arm === 'B' ? 'flat' : 'graph')
        latency.push(Math.round((performance.now() - t) * 100) / 100)
        const knowledge = result.items.map((x) => x.claim)
        const hit =
          key !== null &&
          knowledge.some(
            (c) =>
              c.kind === 'rule' && c.subject === seeds.get(key).subject && c.value === seeds.get(key).value,
          )
        assert.equal(hit, !!(key && n >= key && (arm === 'C' || (arm === 'B' && key === 1))))
        available.push(hit)
        items.push({ subject, question, knowledge })
      }
      const content = JSON.stringify({ project, version, generic, items })
      assert.ok(Buffer.byteLength(content) < 3600)
      for (let round = 1; round <= (model ? 3 : 1); round++) {
        const id = { n, arm, round }
        const rank = createHash('sha256').update(JSON.stringify(id)).digest('hex')
        jobs.push({
          rank,
          run: async () => {
            const { answer, ...cost } = model ? await model.ask(system, content, tool) : {}
            const valid = Array.isArray(answer?.answers) && answer.answers.length === tasks.length
            const answers = tasks.map((_, i) =>
              valid && ['yes', 'no', 'unknown'].includes(answer.answers[i]) ? answer.answers[i] : 'invalid',
            )
            const grounded = answers.map((a, i) => available[i] && tasks[i][2] === a)
            const misleading = answers.map((a, i) => ['yes', 'no'].includes(a) && !grounded[i])
            appendFileSync(
              out,
              JSON.stringify({
                ...id,
                available,
                latency,
                ...(model ? { answers, grounded, misleading, ...cost } : {}),
              }) + '\n',
            )
          },
        })
      }
    }
  }
  await pool(
    jobs.sort((a, b) => a.rank.localeCompare(b.rank)).map((j) => j.run),
    4,
  )
} finally {
  await db.store.close()
  await model?.close()
}
