// No automatic route discovery. The operator provides a local DSH test adapter that
// exports open() => {llm, route, close()}. Only the public, bundled synthetic cases are read.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { guidance, frameInstruction, toolArgs, decodeFrame, intents } from '../src/client/frame.ts'
import { z } from 'zod'
const cases = JSON.parse(readFileSync(new URL('./mixed.json', import.meta.url), 'utf8'))
if (process.env.SYNAP_SYNTHETIC_ONLY !== '1' || !process.argv[2])
  throw Error('explicit operator opt-in and local adapter required')
const { open } = await import(pathToFileURL(process.argv[2]).href)
const p = await open()
const tools = [{ name: 'synap_context', description: frameInstruction, parameters: z.toJSONSchema(toolArgs) }]
const rows = []
try {
  for (const [id, [text, required, forbidden]] of cases.entries()) {
    const start = Date.now()
    const row = { id, ok: false, valid: false, ms: 0 }
    try {
      const signal = AbortSignal.timeout(90000)
      const call = await p.llm.prepareCall({ ...p.route, maxTokens: 1200 }, signal)
      const messages = [
        { role: 'user', id: randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] },
      ]
      const results = []
      for await (const chunk of call.stream({
        ...call.config,
        system: guidance + ' 本次为离线题目判读。每题只提交一次 synap_context。不要执行任务或回复文字。',
        tools,
        messages,
        signal,
      })) {
        if (
          chunk.type === 'block-end' &&
          chunk.block.type === 'tool-call' &&
          chunk.block.name === 'synap_context'
        )
          results.push(chunk.block.arguments)
        if (chunk.type === 'usage') row.tokens = chunk.usage.totalTokens
      }
      row.calls = results.length
      if (results.length === 1) {
        const frame = decodeFrame(JSON.parse(results[0]))
        if (!frame) throw Error('invalid frame')
        const goals = intents(frame)
        row.keys = goals
          .flatMap((g) => [g.problem, g.when, ...g.missing, ...Object.values(g.facets ?? {})])
          .filter(Boolean)
        row.valid = true
        row.ok = required.every((k) => row.keys.includes(k)) && forbidden.every((k) => !row.keys.includes(k))
      }
    } catch {
      row.valid = false
    }
    row.ms = Date.now() - start
    rows.push(row)
    console.log(JSON.stringify(row))
  }
  console.log(
    JSON.stringify({
      total: rows.length,
      ok: rows.filter((r) => r.ok).length,
      valid: rows.filter((r) => r.valid).length,
    }),
  )
} finally {
  await p.close()
}
