// Opt-in, synthetic-only, no access to client sessions, endpoints or the personal DB.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { events, tableEvents } from './implicit-inputs.ts'
import { open } from './implicit-dsh.mjs'
import { ask } from '../src/dsh/host.ts'
import { digest, criteria } from '../src/client/digest.ts'
export const held = JSON.parse(readFileSync(new URL('./discovery-held.json', import.meta.url), 'utf8'))
export const inputs = JSON.parse(readFileSync(new URL('./discovery-inputs.json', import.meta.url), 'utf8'))
export function turn({ field, text }) {
  const e = field ? tableEvents(false) : events(text)
  if (field) {
    e[1].data = events(text)[1].data
    e[3].data.message.content[0].text = JSON.stringify({
      rows: [
        { [field]: 'xy42', target: 'qa47' },
        { [field]: 'bz27', target: 'ma81' },
      ],
    })
  }
  return e
}
const focus =
  criteria +
  '\n不要照抄“资源、接收端”等例子。优先保留可核对的具体技术语义。在允许的字段内保留有依据的术语、工具检查动作、有效条件、分支和反例。存在明确且合规的技术名称时使用 term，必要时转小写。不能把不同术语合并。T 未解释时严禁推断出原名或对象类型。严格遵守上述原输出结构和字段限定。'
export async function run(plan, out) {
  const dir = resolve(out)
  mkdirSync(dir, { recursive: true })
  const file = ({ id, i, arm }) => join(dir, [arm, i, id].join('-') + '.json')
  const pending = plan.filter((r) => !existsSync(file(r)))
  const p = await open(process.env.SYNAP_DSH_BIN)
  let count = 0,
    failures = 0
  console.log('Synthetic tests', pending.length, p.route.model)
  const worker = async () => {
    while (pending.length && failures < 6) {
      const job = pending.shift(),
        { id, i, arm, d } = job,
        ms = Date.now()
      let usage = {}
      const llm = {
        prepareCall: async (...args) => {
          const call = await p.llm.prepareCall(...args)
          return {
            config: call.config,
            async *stream(opts) {
              for await (const chunk of call.stream(opts)) {
                if (chunk.type === 'usage')
                  usage = { input: chunk.usage.inputTokens, output: chunk.usage.outputTokens }
                yield chunk
              }
            },
          }
        },
      }
      try {
        const answer = await ask(
          llm,
          p.route,
          AbortSignal.timeout(90000),
          d,
          job.prompt ?? (arm === 'prompt' ? focus : criteria),
        )
        writeFileSync(file(job), JSON.stringify({ id, i, arm, ms: Date.now() - ms, usage, answer }))
        if (++count % 10 === 0 || count === 1) console.log('finished', count, id)
      } catch (e) {
        console.log('unavailable', id, e?.name)
        failures++
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: 3 }, worker))
  } finally {
    await p.close()
  }
  if (failures) throw Error('incomplete model run')
}
if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes('--synthetic-only') || !process.env.SYNAP_DSH_BIN)
    throw Error('Opt in with --synthetic-only and SYNAP_DSH_BIN')
  const baseline = process.argv.includes('--baseline'),
    unseen = process.argv.includes('--held')
  if (
    baseline &&
    (unseen ||
      JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version !== '1.2.0-rc.7')
  )
    throw Error('Run --baseline with the RC7 source tree only')
  const plan = []
  for (let i = 0; i < (baseline ? 1 : 3); i++)
    for (const row of unseen ? held : inputs)
      for (const arm of baseline ? ['base', 'prompt'] : [unseen ? 'hold' : 'new'])
        plan.push({ id: row.id, i, arm, d: digest(turn(row)) })
  await run(plan, process.env.SYNAP_EVAL_DIR || '.work/discovery')
}
