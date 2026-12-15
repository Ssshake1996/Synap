import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { hostModel } from '../../src/dsh/host.js'
import { type Extract, type Input, extraction, validated } from '../../src/client/observe.js'
import { BadReply, Unavailable } from './replay.js'
import { hash } from './collect.js'
import { content, events, fixtures } from '../../examples/replay.js'
import { Personal } from '../../src/client/local.js'
import { methodSchema, recoveryMethod, fp } from '../../src/shared/method.js'

const maxCalls = 200
// DSH resolves its credentials. Do not invoke a shell, create a session or load other agents.
async function open(origin: string | null) {
  const entry = process.env.SYNAP_DSH_BIN
  if (!entry || !isAbsolute(entry)) throw Error('runtime')
  const native = createRequire(entry)
  const dir = process.env.DSH_HOME || join(homedir(), '.dsh')
  const tree = native('yaml').parse(readFileSync(join(dir, 'profiles/desktop/cordis.patch.yml'), 'utf8'))
  const config = (k: string) => tree.find((x: any) => x.name === '@deepseek-ai/' + k)?.config
  const { provider, model } = config('dsh-agent-default-model')
  const profile = config('dsh-llm-pi-ai').providers[provider]
  const url = new URL(profile.baseURL)
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^https:$/.test(url.protocol) ||
    (origin !== null && (!origin || url.origin !== origin))
  )
    throw Error('route')
  const ctx = new (native('@deepseek-ai/cordis').Context)()
  const fibers: any[] = []
  const close = async () => {
    for (const f of fibers.reverse()) await f?.dispose()
  }
  try {
    fibers.push(
      await ctx.plugin(native('@deepseek-ai/dsh-credentials-local').default, { watch: false, dshHome: dir }),
    )
    fibers.push(await ctx.plugin(native('@deepseek-ai/dsh-llm').default))
    fibers.push(
      await ctx.plugin(native('@deepseek-ai/dsh-llm-pi-ai'), { providers: { [provider]: profile } }),
    )
    const usage = { calls: 0, totalTokens: 0, metered: 0 }
    const client = hostModel({
      async prepareCall(config, signal) {
        if (++usage.calls > maxCalls) throw Error('limit')
        const call = await ctx.llm.prepareCall(config, signal)
        if (call.config.model !== model) throw Error('model changed')
        return {
          config: call.config,
          async *stream(options) {
            let total
            for await (const chunk of call.stream(options)) {
              if (chunk.type === 'usage' && Number.isSafeInteger(chunk.usage?.totalTokens))
                total = chunk.usage.totalTokens
              yield chunk
            }
            if (total !== undefined) {
              usage.totalTokens += total
              usage.metered++
            }
          },
        }
      },
    })
    const extract: Extract = async (input, _, signal) => {
      if (
        /"(?:source|binding|started|path|actual|expected|arguments|command|content|name|id)"\s*:|[a-f0-9]{64}/i.test(
          JSON.stringify(input),
        )
      )
        throw Error('projection')
      try {
        return await client(input, { provider, model }, signal)
      } catch (e) {
        if (e instanceof z.ZodError || e instanceof SyntaxError) throw new BadReply()
        throw e
      }
    }
    return { close, extract, usage }
  } catch (e) {
    await close()
    throw e
  }
}

export function live(origin: string) {
  if (!origin || new URL(origin).origin !== origin) throw Error('missing approved origin')
  return open(origin)
}

export function statusControl() {
  const rows = events({ id: 'status', domain: 'data', events: ['bad', 'ok', 'ok'] })
  for (const e of rows) {
    const d = e.data
    if (e.type === 'tool/call') {
      d.name = 'list_records'
      d.arguments = '{"page":1}'
    }
    if (e.type === 'tool/result') {
      d.message.isError = d.turn === 1
      d.message.content = content(d.turn === 3 ? 'items' : 'failed')
    }
  }
  return rows
}
export const controlSchema = z.strictObject({
  version: z.literal(1),
  usage: z.strictObject({
    calls: z.int().nonnegative(),
    totalTokens: z.int().nonnegative(),
    metered: z.int().nonnegative(),
  }),
  predictions: z.array(z.strictObject({ key: z.hash('sha256'), answer: extraction })),
  cases: z.array(z.strictObject({ ok: z.boolean(), selected: z.boolean(), expected: z.boolean() })),
})
export type Controls = z.infer<typeof controlSchema>
export function cached(c: Controls): Extract {
  const data = controlSchema.parse(c)
  const replies = new Map(data.predictions.map((p) => [p.key, p.answer]))
  if (replies.size !== c.predictions.length) throw Error('ambiguous control')
  return async (input: Input) => {
    const answer = replies.get(hash(input))
    if (!answer) throw new Unavailable()
    return answer
  }
}

// This command has no session argument or native log reader. Only repository fixtures are eligible.
export async function calibrate() {
  const model = await open(null)
  try {
    return await controls(model.extract, model.usage)
  } finally {
    await model.close()
  }
}
export async function controls(adapter: Extract, usage: Controls['usage']) {
  const gold = JSON.parse(readFileSync(new URL('../expected.json', import.meta.url), 'utf8'))
  const rows = fixtures.map((f) => ({ id: f.id, events: events(f), legacy: !!f.private }))
  rows.push({ id: 'lexical', events: statusControl(), legacy: false })
  const predictions = new Map<string, z.infer<typeof extraction>>()
  const cases = []
  for (const item of rows) {
    const db = new Personal(':memory:')
    let selected = false
    try {
      if (item.legacy) db.protect('synthetic')
      for (const e of item.events) {
        db.ingest('synthetic', e)
        if (e.type === 'turn/end')
          await db.drain(async (input, route, signal) => {
            selected = true
            const key = hash(input)
            if (!predictions.has(key))
              predictions.set(key, validated(input, await adapter(input, route, signal)))
            return predictions.get(key)
          })
      }
      const expected =
        item.id === 'lexical'
          ? methodSchema.parse({
              problem: 'toolStatus',
              preconditions: ['paired'],
              steps: ['pairCall', 'readHost', 'readBody', 'compareSignals'],
              branches: [{ when: 'textConflict', then: 'pause' }],
              verify: 'reconcile',
              stop: 'unknown',
            })
          : gold[item.id]
            ? methodSchema.parse(
                recoveryMethod(gold[item.id][0], {
                  ineffective: gold[item.id][1],
                  correction: gold[item.id][2],
                }),
              )
            : null
      const methods = db.rows('SELECT card FROM issues WHERE card IS NOT NULL')
      const ok =
        !db.get('SELECT 1 FROM issues WHERE attempts>0') &&
        (expected
          ? methods.length === 1 && fp(JSON.parse(methods[0].card)) === fp(expected)
          : !methods.length && !selected)
      cases.push({ ok, expected: !!expected, selected })
    } finally {
      db.close()
    }
  }
  return controlSchema.parse({
    version: 1,
    usage,
    predictions: Array.from(predictions, ([key, answer]) => ({ key, answer })),
    cases,
  })
}
