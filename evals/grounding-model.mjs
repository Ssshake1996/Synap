import { appendFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { declarations } from './grounding-cases.mjs'
import { openModel, pool, newLedger } from './learning-model.mjs'
import { learnInstruction, learnSourceGuide, learnArgs, extractClaims } from '../src/shared/claims.ts'
const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
function correct(id, claims) {
  const label = labels['learn-' + id]
  if (!label) return claims.length === 0
  const [project, version, subject, kind, predicate, value, condition, refs] = label
  if (claims.length !== 1) return false
  const c = claims[0]
  return (
    c.project === project &&
    c.version === version &&
    c.subject === subject &&
    c.kind === kind &&
    c.predicate.includes(predicate) &&
    c.value === value &&
    (condition
      ? [condition, '在' + condition + '时', condition + '时', 'during ' + condition].includes(c.condition)
      : c.condition === '') &&
    JSON.stringify(c.related) === JSON.stringify(refs)
  )
}
const [, , adapter, out] = process.argv
newLedger(out)
const model = await openModel(adapter)
try {
  for (let round = 1; round <= 3; round++)
    await pool(
      declarations.map(([id, source]) => async () => {
        const { answer, ...meta } = await model.ask(
          '当前正在处理一条用户消息。只调用一次 synap_learn，不执行任何任务。' + learnSourceGuide(source),
          source,
          { name: 'synap_learn', description: learnInstruction, parameters: z.toJSONSchema(learnArgs) },
        )
        const input = learnArgs.safeParse(answer)
        const claims = extractClaims(source, answer)
        const valid = !meta.error && input.success
        const passed = valid && correct(id, claims)
        appendFileSync(
          out,
          JSON.stringify({
            round,
            id,
            ...meta,
            positive: !!labels['learn-' + id],
            valid,
            passed,
            claims,
            proposal: input.success ? input.data.entries : [],
          }) + '\n',
        )
      }),
      3,
    )
} finally {
  await model.close()
}
