import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { resolve, dirname, relative, sep, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { learnArgs, learnInstruction, extractClaims } from '../src/shared/claims.ts'
import { teachings } from './learning-cases.ts'
export function newLedger(file) {
  const root = realpathSync(resolve(import.meta.dirname, '..'))
  if (!file) throw Error('Provide a new project-local ledger file')
  const dest = resolve(file)
  const rel = relative(root, dest)
  if (isAbsolute(rel) || !rel.startsWith('.work' + sep) || !rel.endsWith('.jsonl'))
    throw Error('Keep results under the project .work directory')
  let dir = root
  for (const name of dirname(rel).split(sep)) {
    dir = resolve(dir, name)
    mkdirSync(dir, { recursive: true })
    if (realpathSync(dir) !== dir) throw Error('Use a project-local directory without redirects')
  }
  writeFileSync(dest, '', { flag: 'wx', mode: 0o600 })
}
export async function openModel(adapter) {
  if (process.env.SYNAP_SYNTHETIC_ONLY !== '1' || !adapter || !process.env.SYNAP_EVAL_MODEL)
    throw Error('Public synthetic tests require opt-in and an approved route')
  const p = await (await import(pathToFileURL(adapter).href)).open()
  if (p.route.model !== process.env.SYNAP_EVAL_MODEL) {
    await p.close()
    throw Error('wrong model')
  }
  return {
    close: () => p.close(),
    async ask(system, text, tool) {
      let tokens = 0
      const start = Date.now()
      try {
        const signal = AbortSignal.timeout(90000)
        const call = await p.llm.prepareCall({ ...p.route, maxTokens: 1000 }, signal)
        if (call.config.model !== p.route.model) throw Error()
        const messages = [
          { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }], id: randomUUID() },
        ]
        const outputs = []
        for await (const c of call.stream({ ...call.config, system, tools: [tool], messages, signal })) {
          if (c.type === 'block-end' && c.block.type === 'tool-call' && c.block.name === tool.name)
            outputs.push(c.block.arguments)
          if (c.type === 'usage') tokens = c.usage.totalTokens
        }
        if (outputs.length === 1) return { answer: JSON.parse(outputs[0]), tokens, ms: Date.now() - start }
      } catch {}
      return { tokens, ms: Date.now() - start, error: true }
    },
  }
}
export async function pool(jobs, n = 3) {
  let i = 0
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (i < jobs.length) await jobs[i++]()
    }),
  )
}
export async function learn(model, i) {
  const source = teachings[i]
  const { answer, ...meta } = await model.ask(
    '当前正在处理一条用户消息。只调用一次 synap_learn，不执行任何任务。',
    source,
    { name: 'synap_learn', description: learnInstruction, parameters: z.toJSONSchema(learnArgs) },
  )
  const claims = extractClaims(source, answer)
  const parsed = learnArgs.safeParse(answer)
  return {
    i,
    ...meta,
    proposed: parsed.success ? parsed.data.entries.length : -1,
    claims,
    ...(parsed.success && parsed.data.entries.length > claims.length
      ? { proposal: parsed.data.entries }
      : {}),
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const output = process.argv[3]
  newLedger(output)
  const p = await openModel(process.argv[2])
  try {
    for (let round = 1; round <= 3; round++)
      await pool(
        teachings.map(
          (_, i) => async () =>
            appendFileSync(output, JSON.stringify({ round, ...(await learn(p, i)) }) + '\n'),
        ),
        4,
      )
  } finally {
    await p.close()
  }
}
