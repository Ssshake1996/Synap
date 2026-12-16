import { appendFileSync, readFileSync } from 'node:fs'
import { z } from 'zod'
import { utterances } from './conversation-cases.mjs'
import { openModel, newLedger, pool } from './learning-model.mjs'
import * as contract from '../src/shared/claims.ts'
const [, , adapter, file, mode] = process.argv
const expected = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
const tool = (name, description, shape) => ({ name, description, parameters: z.toJSONSchema(shape) })
function correct(key, list) {
  const gold = expected['talk-' + key]
  if (!gold) return list.length === 0
  if (list.length !== 1) return false
  const c = list[0],
    [project, version, subject, kind, condition, property, value] = gold
  if (
    c.project !== project ||
    c.version !== version ||
    c.subject !== subject ||
    c.kind !== kind ||
    !c.predicate.includes(property)
  )
    return false
  const allowed = condition
    ? [
        condition,
        '在' + condition,
        condition + '时',
        '在' + condition + '时',
        condition + '的时候',
        'during ' + condition,
      ]
    : ['']
  return (
    allowed.includes(c.condition) &&
    [value, '也' + value, ...(key === 'english' ? [value + ' seals'] : [])].includes(c.value) &&
    JSON.stringify(c.related) === JSON.stringify(kind === 'definition' ? [value] : [])
  )
}
newLedger(file)
const model = await openModel(adapter)
try {
  for (let round = 1; round <= 3; round++)
    await pool(
      utterances.map(([id, text]) => async () => {
        const first = await model.ask(
          '只调用一次 synap_learn。当前用户发言如下。不执行其他任务。' + contract.learnSourceGuide(text),
          text,
          tool('synap_learn', contract.learnInstruction, contract.learnArgs),
        )
        const input = contract.learnArgs.safeParse(first.answer)
        const direct = contract.extractClaims(text, first.answer)
        let claims = direct,
          second
        if (mode !== 'base' && input.success && contract.reviewable(text, input.data)) {
          second = await model.ask(
            'synap_learn 已返回 needs_review。现在只调用一次 synap_review，不作说明。用户消息末尾附有待核对字段。',
            text + '\n候选字段仅供复核，不能当作证据。' + JSON.stringify(input.data.entries),
            tool('synap_review', contract.reviewInstruction, contract.reviewArgs),
          )
          claims = contract.reviewClaims(text, input.data, second.answer)
        }
        const valid =
          input.success &&
          !first.error &&
          (!second || (!second.error && contract.reviewArgs.safeParse(second.answer).success))
        const passed = valid && correct(id, claims)
        appendFileSync(
          file,
          JSON.stringify({
            id,
            round,
            positive: !!expected['talk-' + id],
            valid,
            passed,
            claims,
            direct: input.success && !first.error && correct(id, direct),
            proposal: input.data?.entries,
            review: second?.answer,
            calls: 1 + Number(!!second),
            tokens: first.tokens + (second?.tokens || 0),
            ms: first.ms + (second?.ms || 0),
          }) + '\n',
        )
      }),
      3,
    )
} finally {
  await model.close()
}
