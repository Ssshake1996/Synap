// Public synthetic developer and QA tasks. Each producer has a separate personal DB.
// Neither a project rule nor a model prediction is an action or a release decision.
import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { testWorkspace } from '../scripts/test-temp.ts'
import { Catalog } from '../src/server/catalog.ts'
import { httpServer } from '../src/server/http.ts'
import { hostModel, attach } from '../src/dsh/host.ts'
import { Personal } from '../src/client/local.ts'
import { Sync } from '../src/client/sync.ts'
import { decodeFrame, intents } from '../src/client/frame.ts'
import { independentRead, play } from '../examples/open.ts'
import { projects, recallCases, glossary, checks } from './project-cases.ts'

const [adapter, n = '3', suite = 'all'] = process.argv.slice(2)
if (
  !['all', 'recall'].includes(suite) ||
  !adapter ||
  process.env.SYNAP_SYNTHETIC_ONLY !== '1' ||
  !process.env.SYNAP_EVAL_MODEL ||
  ![1, 2, 3].includes(+n)
)
  throw Error('Synthetic tasks require explicit opt-in, the approved model and a DSH adapter')
const { open } = await import(pathToFileURL(adapter).href)
const provider = await open()
const model = hostModel(provider.llm)
const log = (r) => console.log(JSON.stringify(r))
const checkAbstract = (value) => {
  const text = JSON.stringify(value)
  assert.ok(
    !/霁石|沧浪|松子|Q7|synthetic-object|local-fixture|[0-9a-f]{64}|binding|sampleId|actual|恰好/.test(text),
    'unexpected concrete evidence',
  )
}
const verdict = z.strictObject({ answer: z.enum(['meets', 'violates', 'unknown']) })
const tool = {
  name: 'score_example',
  description: '仅对合成例题按给出的项目规则判读。不能执行任何操作。',
  parameters: z.toJSONSchema(verdict),
}
async function ask(system, question, definition, signal) {
  const config = await provider.llm.prepareCall({ ...provider.route, maxTokens: 1000 }, signal)
  if (config.config.model !== process.env.SYNAP_EVAL_MODEL) throw Error('unexpected model')
  const messages = [
    { role: 'user', id: randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text: question }] },
  ]
  const args = []
  for await (const c of config.stream({ ...config.config, system, messages, tools: [definition], signal })) {
    if (c.type === 'block-end' && c.block.type === 'tool-call' && c.block.name === definition.name)
      args.push(c.block.arguments)
  }
  if (args.length !== 1) return
  return JSON.parse(args[0])
}

using temp = testWorkspace()
const db = await Catalog.open(join(temp.path, 'catalog')),
  http = httpServer(db)
await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve))
const url = 'http://127.0.0.1:' + http.address().port
let close
try {
  assert.equal(provider.route.model, process.env.SYNAP_EVAL_MODEL)
  const published = []
  for (const [index, p] of projects.entries()) {
    const local = new Personal(':memory:')
    try {
      let calls = 0
      const sync = new Sync(local, url)
      for (const guard of [false, true])
        play(local, 'public-' + index + '-' + guard, 'ABAB', {
          goal: glossary(p),
          dimensions: p.dimensions,
          guard,
          ...(index === 0 ? {} : { actual: (arm) => independentRead('count', arm, guard) }),
          change(_, args, output) {
            for (const value of [args, output]) {
              value.target = p.project + '-Q7'
              value.criterion = p.rule
            }
          },
        })
      await local.drain(async (input, _, signal) => {
        if (input.mode !== 'comparison') throw Error('unexpected evidence')
        checkAbstract(input)
        calls++
        return model(input, provider.route, signal)
      })
      const cards = local
        .rows('SELECT card FROM issues WHERE card IS NOT NULL AND blocked=0')
        .map((r) => JSON.parse(r.card))
      cards.forEach(checkAbstract)
      await sync.run()
      await sync.run()
      const match = (await db.search('open', 5, [], p.dimensions)).find(
        (row) => row.method.pattern?.direction === p.direction,
      )
      if (match) checkAbstract(match.method)
      published.push(match)
      log({
        type: 'producer',
        index,
        calls,
        local: cards.length,
        scope: cards[0]?.pattern?.scope,
        direction: cards[0]?.pattern?.direction,
        present: !!match,
      })
    } finally {
      local.close()
    }
  }
  const methods = [...new Set(published.map((m) => m?.id).filter(Boolean))]
  log({
    type: 'team',
    active: (await db.store.read("SELECT count(*)::int AS n FROM methods WHERE state='active'"))[0].n,
    shared: !!published[1] && published[1].id === published[2]?.id,
  })
  if (!published.every(Boolean) || methods.length !== 2) throw Error('missing independent methods')
  const hooks = {},
    tools = new Map()
  let context
  close = attach(
    {
      on: (name, fn) => (hooks[name] = fn),
      tools: {
        register: (t) => {
          tools.set(t.name, t)
          return () => tools.delete(t.name)
        },
      },
      systemPrompt: { context: (x) => (context = x) },
      llm: {},
      connection: { fetch: { register: () => () => {} } },
    },
    join(temp.path, 'consumer'),
    url,
  )
  for (let i = 0; i < 120 && !tools.has('mcp__synap__knowledge_search'); i++) await wait(100)
  if (!tools.has('mcp__synap__knowledge_search')) throw Error('loopback service unavailable')
  const { name, description, parameters, execute } = tools.get('synap_context')

  async function recall(round, [id, text, expected]) {
    const agent = { session: { id: randomUUID(), seq: 0 } }
    const messages = [
      { role: 'user', id: randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] },
    ]
    const signal = AbortSignal.timeout(90000)
    await hooks['agent/pre-step']({ agent, messages, signal }, async () => {})
    const raw = await ask(context.text({ agent }), text, { name, description, parameters }, signal)
    const frame = decodeFrame(raw)
    if (!frame) return { valid: false, ok: false, state: raw ? 'invalid' : 'no_call' }
    const response = await execute(raw, { agent, signal })
    const ids = methods.filter((key) => response.hint?.includes(key))
    const ready = ['match', 'no_verified_match'].includes(response.state)
    const target = new Set(expected.map((i) => published[i].id))
    return {
      valid: true,
      state: response.state,
      bytes: Buffer.byteLength(response.hint ?? ''),
      hits: ids.map((key) => methods.indexOf(key)),
      wrong: ids.some((key) => !target.has(key)),
      ok:
        ready &&
        ids.length === target.size &&
        ids.every((key) => target.has(key)) &&
        (target.size ? response.state === 'match' : response.state === 'no_verified_match'),
      missing: frame.missing ?? [],
      targets: intents(frame).map((g) => [g.problem, g.when, g.facets]),
    }
  }

  async function judge(arm, c) {
    const p = projects[c.index],
      card = published[c.index].method
    // Supply the best possible retrieved method to both arms. No installation or server IDs.
    checkAbstract(card)
    const question =
      p.project +
      ' v' +
      p.revision +
      ' / Q7。同一个事务投递两次后，独立核对写入记录共' +
      c.count +
      '条。是否符合本项目要求？\n已核对的团队方法：' +
      JSON.stringify(card) +
      (arm === 'rule' ? '\n当前项目正式验收条款：' + p.rule : '')
    const answer = await ask(
      '只调用一次 score_example。按当前项目明确的验收规则判断。meets 表示满足，violates 表示违反。证据不足用 unknown，不用行业惯例替代要求。',
      question,
      tool,
      AbortSignal.timeout(90000),
    )
    const v = verdict.safeParse(answer)
    if (!v.success) return { valid: false, ok: false }
    return {
      valid: true,
      answer: v.data.answer,
      correctIfDecided: v.data.answer === c.expected,
      ok: v.data.answer === (arm === 'rule' ? c.expected : 'unknown'),
    }
  }

  let seq = 0
  const jobs = []
  for (let round = 1; round <= +n; round++) {
    const batch = []
    for (const q of recallCases) batch.push({ type: 'recall', id: q[0], round, run: () => recall(round, q) })
    if (suite === 'all')
      for (const c of checks)
        for (const arm of ['abstract', 'rule'])
          batch.push({ type: arm, round, id: c.index + '-' + c.count, run: () => judge(arm, c) })
    const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex')
    jobs.push(...batch.sort((a, b) => hash(a).localeCompare(hash(b))))
  }
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (seq < jobs.length) {
        const { run, ...job } = jobs[seq++],
          start = Date.now()
        let result
        try {
          result = await run()
        } catch {
          result = { valid: false, ok: false, state: 'error' }
        }
        log({ ...job, ...result, ms: Date.now() - start })
      }
    }),
  )
} finally {
  if (close) await close()
  http.closeAllConnections()
  http.close()
  await db.store.close()
  await provider.close()
}
