// Optional synthetic integration. The adapter belongs to the tester, and no DSH profile or
// session is opened by Synap. All methods, procedures and model inputs here are synthetic.
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { decodeFrame, intents } from '../src/client/frame.ts'
import { Catalog } from '../src/server/catalog.ts'
import { httpServer } from '../src/server/http.ts'
import { hostModel, attach } from '../src/dsh/host.ts'
import { Personal } from '../src/client/local.ts'
import { Sync } from '../src/client/sync.ts'
import { play, independentRead, snapshot } from '../examples/open.ts'
if (process.env.SYNAP_SYNTHETIC_ONLY !== '1' || !process.argv[2])
  throw Error('explicit opt-in and adapter required')
const { open } = await import(pathToFileURL(process.argv[2]).href)
const p = await open()
const root = mkdtempSync(join(tmpdir(), 'synap-live-'))
const db = await Catalog.open(join(root, 'team')),
  http = httpServer(db)
await new Promise((r) => http.listen(0, '127.0.0.1', r))
const url = 'http://127.0.0.1:' + http.address().port
const l = new Personal(':memory:'),
  a = new Sync(l, url),
  caller = hostModel(p.llm)
const tasks = [
  [
    snapshot,
    'Inventory imports complete snapshots. A delayed older event arrives last and lowers the visible revision. How do I isolate this?',
  ],
  [
    { scope: 'record', factor: 'boundary', measure: 'date', unit: 'day' },
    '每条独立的结算记录在午夜前后计算出来的业务归属日期变大了，可以怎样设计一个可验证的对照？',
  ],
  [
    { scope: 'transaction', factor: 'repetitions', measure: 'count', unit: 'items' },
    '同一个事务重复投递两次，下游写入次数也随之增加，怎么验证副作用？',
  ],
]
let close
try {
  let calls = 0
  for (const [i, [dimensions]] of tasks.entries()) {
    for (const guard of [false, true]) {
      play(l, 'public-' + i + '-' + guard, 'ABAB', {
        dimensions,
        guard,
        ...(i ? { actual: (arm) => independentRead(dimensions.measure, arm, guard) } : {}),
      })
    }
    await l.drain(async (input, _, signal) => {
      if (
        input.mode !== 'comparison' ||
        /synthetic-object|local-fixture|[0-9a-f]{64}|binding|sampleId|actual/.test(JSON.stringify(input))
      )
        throw Error('unexpected projection')
      calls++
      return caller(input, p.route, signal)
    })
  }
  await a.run()
  await a.run()
  console.log(
    JSON.stringify({
      calls,
      published: (await db.store.read("SELECT count(*)::int n FROM methods WHERE state='active'"))[0].n,
    }),
  )
  const hooks = {},
    tools = new Map()
  let context
  close = attach(
    {
      on: (event, fn) => (hooks[event] = fn),
      systemPrompt: { context: (provider) => (context = provider) },
      tools: {
        register: (tool) => {
          tools.set(tool.name, tool)
          return () => tools.delete(tool.name)
        },
      },
      llm: {},
      connection: { fetch: { register: () => () => {} } },
    },
    join(root, 'consumer'),
    url,
  )
  for (let i = 0; i < 100 && !tools.has('mcp__synap__knowledge_search'); i++) await wait(100)
  if (!tools.has('mcp__synap__knowledge_search')) throw Error('offline')
  const { name, description, parameters, execute } = tools.get('synap_context')
  for (const [i, [dimensions, text]] of tasks.entries()) {
    const agent = { session: { id: 'consumer-' + i, seq: 0 } },
      signal = AbortSignal.timeout(90000)
    const messages = [
      { role: 'user', id: randomUUID(), source: { kind: 'user' }, content: [{ type: 'text', text }] },
    ]
    await hooks['agent/pre-step']({ agent, messages, signal }, async () => {})
    // Only the registered read-only context tool is offered. Never execute model-proposed operations.
    let called = false,
      matched = false,
      stage = 'not_called',
      interpretation = []
    const start = Date.now()
    try {
      const call = await p.llm.prepareCall({ ...p.route, maxTokens: 1000 }, signal)
      for await (const c of call.stream({
        ...call.config,
        system: context.text({ agent }),
        messages,
        tools: [{ name, description, parameters }],
        signal,
      })) {
        if (c.type === 'block-end' && c.block.type === 'tool-call' && c.block.name === name && !called) {
          called = true
          const args = JSON.parse(c.block.arguments),
            frame = decodeFrame(args)
          stage = 'decode'
          if (frame)
            interpretation = intents(frame).map((g) => ({
              facets: g.facets,
              problem: g.problem,
              missing: g.missing,
            }))
          const result = await execute(args, { agent, signal })
          stage = frame ? result.state : 'invalid'
          const [expected] = await db.search('open', 5, [], dimensions)
          matched = !!expected && result.state === 'match' && result.hint.includes(expected.id)
        }
      }
    } catch {
      matched = false
    }
    console.log(
      JSON.stringify({
        measure: dimensions.measure,
        called,
        matched,
        stage,
        interpretation,
        ms: Date.now() - start,
      }),
    )
  }
} finally {
  if (close) await close()
  l.close()
  http.closeAllConnections()
  http.close()
  await db.store.close()
  await p.close()
}
