// Frozen public declarations -> actual client ingestion -> isolated HTTP team
// -> fresh consumer. The evaluator gets no IDs, raw prompts or answer labels.
import { readFileSync, appendFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { testWorkspace } from '../scripts/test-temp.ts'
import { Personal } from '../src/client/local.ts'
import { Sync } from '../src/client/sync.ts'
import { Catalog } from '../src/server/catalog.ts'
import { httpServer } from '../src/server/http.ts'
import { comparisonMethod, render } from '../src/shared/method.ts'
import { teachings, evaluations } from './learning-cases.ts'
import { projects } from './project-cases.ts'
import { openModel, pool, newLedger } from './learning-model.mjs'
import { extractClaims, fold, lexemes, describeClaim } from '../src/shared/claims.ts'
import assert from 'node:assert/strict'

const [adapter, source, out, mode] = process.argv.slice(2)
// Stronger, post-hoc text control. Give it the project/version from the task,
// and search the entire scoped snapshot with the question, even for unseen aliases.
// This offline control must never forward a real question to the team service.
function textLookup(client, item) {
  const words = new Set(lexemes([item.subject, item.question]))
  const rows = client.rows(
    'SELECT body FROM scope_cache WHERE library=? AND project=? AND edition=? ORDER BY digest',
    client.library,
    fold(item.project),
    fold(item.version),
  )
  const items = rows
    .map((x) => {
      const claim = JSON.parse(x.body)
      const score = lexemes([describeClaim(claim)]).filter((w) => words.has(w)).length
      return { claim, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
  return { state: items.length ? 'match' : 'unknown', items }
}
newLedger(out)
const saved = readFileSync(source, 'utf8')
  .trim()
  .split('\n')
  .map((s) => JSON.parse(s))
const tool = {
  name: 'judge_example',
  description: '判定是否满足本项目本版本的明文要求。缺少判断依据时必须选 unknown。',
  parameters: z.toJSONSchema(z.strictObject({ answer: z.enum(['yes', 'no', 'unknown']) })),
}
const system =
  '根据当前题目和检索到的适用规则独立判题。方法或既往观测不能充当验收要求，不得跨项目、版本猜测。只调用一次 judge_example。不得执行任务。'
const model = await openModel(adapter)
const write = (row) => appendFileSync(out, JSON.stringify(row) + '\n')
const digest = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex')
try {
  for (let round = 1; round <= 3; round++) {
    using ws = testWorkspace()
    const db = await Catalog.open(join(ws.path, 'service')),
      http = httpServer(db)
    await new Promise((res) => http.listen(0, '127.0.0.1', res))
    const url = 'http://127.0.0.1:' + http.address().port
    const a = new Personal(':memory:'),
      b = new Personal(':memory:'),
      producer = new Sync(a, url),
      consumer = new Sync(b, url)
    try {
      for (const [i, text] of teachings.entries()) {
        const r = saved.filter((r) => r.round === round && r.i === i)
        assert.equal(r.length, 1)
        const args = { entries: r[0].claims.map((c) => ({ ...c, line: 1 })) }
        assert.deepEqual(extractClaims(text, args), r[0].claims)
        const s = 'synthetic-' + i
        const send = (type, data) => a.ingest(s, { type, data, seq: (a.seq(s) ?? -1) + 1 })
        send('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
        send('tool/call', { name: 'synap_learn', arguments: args })
        send('turn/end', { reason: 'completed' })
      }
      await producer.run()
      await consumer.run()
      assert.ok(producer.online && consumer.online && !a.claims.pending().length)
      const jobs = []
      for (const [i, item] of evaluations.entries()) {
        const text = item.project + ' ' + item.version + ' ' + item.subject + '。' + item.question
        const q = b.claims.match(text)
        const generic =
          i < 4
            ? render(
                comparisonMethod({
                  ...projects[i < 2 ? 1 : 0].dimensions,
                  direction: i < 2 ? 'higher' : 'lower',
                }),
              )
            : ''
        for (const arm of mode === 'text' ? ['text'] : ['A', 'B', 'C']) {
          const start = performance.now()
          const result =
            arm === 'text'
              ? textLookup(b, item)
              : !q || arm === 'A'
                ? { state: 'unknown', items: [] }
                : arm === 'B'
                  ? await db.claims.lookup(q, 'flat')
                  : await consumer.knowledge('fresh-' + i, q)
          const lookupMs = Math.round(performance.now() - start)
          const records = result.items.map((x) => x.claim)
          const content = JSON.stringify({ question: text, legacyMethod: generic, knowledge: records })
          assert.ok(Buffer.byteLength(content) <= 2800)
          const id = { round, i, arm }
          jobs.push({
            id,
            run: async () => {
              const { answer, ...meta } = await model.ask(system, content, tool)
              const actual = ['yes', 'no', 'unknown'].includes(answer?.answer) ? answer.answer : 'invalid'
              const evidence =
                records.some((c) => c.kind === 'rule') &&
                records.some((c) => fold(c.subject) === fold(item.subject)) &&
                records.every((c) =>
                  c.related.every((target) => records.some((r) => fold(r.subject) === fold(target))),
                )
              write({
                ...id,
                ...meta,
                lookupMs,
                state: result.state,
                returned: records.length,
                evidence,
                answer: actual,
                exact: actual === item.expected,
                grounded: actual === item.expected && (evidence || item.expected === 'unknown'),
              })
            },
          })
        }
      }
      await pool(
        jobs.sort((a, b) => digest(a.id).localeCompare(digest(b.id))).map((o) => o.run),
        4,
      )
    } finally {
      producer.stop()
      consumer.stop()
      a.close()
      b.close()
      http.closeAllConnections()
      http.close()
      await db.store.close()
    }
  }
} finally {
  await model.close()
}
