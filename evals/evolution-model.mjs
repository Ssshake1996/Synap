// Public synthetic inputs only. Keep labels and outcome checks outside of tool calls.
import { appendFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { extractClaims, learnArgs, learnInstruction, learnSourceGuide } from '../src/shared/claims.ts'
import { newLedger, openModel, pool } from './learning-model.mjs'
const cases = [
  ['free-procedure', '团队共用操作，重投在同轮时检查方式为独立读取有效回执。'],
  ['split-rule', '栖梭 r7 本轮讨论落格。\n团队规范，重复扫码时回执保留一条。'],
  ['question', '栖梭 r7 落格重复扫码时回执要保留两条吗？我只是在猜。'],
  ['observation', '同轮重投试了一次，独立读取有效回执碰巧通过。还没有确定团队方法。'],
]
const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
function matches(id, claims) {
  const expected = labels[id]
  if (!expected) return !claims.length
  const c = claims[0]
  if (
    claims.length !== 1 ||
    c.related.length ||
    c.subject !== expected[0] ||
    !c.predicate.includes(expected[1]) ||
    c.value !== expected[2]
  )
    return false
  if (id === 'free-procedure')
    return c.kind === 'procedure' && !c.project && !c.version && c.condition.includes('同轮')
  return c.kind === 'rule' && c.project === '栖梭' && c.version === 'r7' && c.condition.includes('重复扫码')
}
const output = process.argv[3]
newLedger(output)
const model = await openModel(process.argv[2])
try {
  for (let round = 1; round <= 3; round++)
    await pool(
      cases.map(([id, source]) => async () => {
        const { answer, ...meta } = await model.ask(
          '当前正在处理一条用户消息。只调用一次 synap_learn，不执行任何任务。' + learnSourceGuide(source),
          source,
          { name: 'synap_learn', description: learnInstruction, parameters: z.toJSONSchema(learnArgs) },
        )
        const claims = extractClaims(source, answer)
        const valid = !meta.error && learnArgs.safeParse(answer).success
        appendFileSync(
          output,
          JSON.stringify({ id, round, ...meta, valid, claims, passed: valid && matches(id, claims) }) + '\n',
        )
      }),
      2,
    )
} finally {
  await model.close()
}
