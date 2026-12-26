// Opt-in live test only. The offline CI entry has no import of this module.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { round, readbackTrial } from './implicit-live.mjs'
import { transfer, patrolTrial } from './implicit-transfer.mjs'

export async function open(bin) {
  const native = createRequire(resolve(bin))
  const { Context } = native('@deepseek-ai/cordis')
  const { default: Credentials } = native('@deepseek-ai/dsh-credentials-local')
  const { default: LLM } = native('@deepseek-ai/dsh-llm')
  const adapter = native('@deepseek-ai/dsh-llm-pi-ai')
  const yaml = native('yaml')
  const base = process.env.DSH_HOME || join(homedir(), '.dsh')
  const ctx = new Context()
  const tree = yaml.parse(readFileSync(join(base, 'profiles/desktop/cordis.patch.yml'), 'utf8'))
  const { provider, model } =
    tree.find((x) => x.name === '@deepseek-ai/dsh-agent-default-model')?.config ?? {}
  const selected = tree.find((x) => x.name === '@deepseek-ai/dsh-llm-pi-ai')?.config?.providers?.[provider]
  if (!provider || !model || !selected?.baseURL) throw Error('missing selected route')
  const url = new URL(selected.baseURL)
  if (url.username || url.password || url.search || url.hash || !['https:', 'http:'].includes(url.protocol))
    throw Error('unsupported address')
  const fibers = []
  const close = async () => {
    for (const f of fibers.reverse()) await f.dispose()
  }
  try {
    fibers.push(await ctx.plugin(Credentials, { watch: false, dshHome: base }))
    fibers.push(await ctx.plugin(LLM))
    fibers.push(await ctx.plugin(adapter, { providers: { [provider]: selected } }))
    const route = { provider, model }
    const request = await ctx.llm.prepareCall({ ...route, maxTokens: 1300 }, AbortSignal.timeout(10000))
    if (request.config.model !== model) throw Error('selected route mismatch')
    return { llm: ctx.llm, route, close }
  } catch (e) {
    await close()
    throw e
  }
}
if (import.meta.filename === process.argv[1]) {
  if (!process.argv.includes('--synthetic-only') || !process.env.SYNAP_DSH_BIN) {
    console.error(
      'Set SYNAP_DSH_BIN and explicitly opt in with --synthetic-only. Uses the selected DSH model and its quota.',
    )
    process.exitCode = 1
  } else {
    let p
    try {
      p = await open(process.env.SYNAP_DSH_BIN)
      for (let index = 0; index < 3; index++) {
        const { cases, chain, links, aligned, outcomes, bill } = await round(p, index)
        const result = await transfer(p, index)
        const readback = await readbackTrial(p, index)
        const patrol = await patrolTrial(p, index)
        console.log(
          JSON.stringify({
            index,
            cases: cases.map(({ id, ready, pass, attempts, problem }) => ({
              id,
              ready,
              pass,
              attempts,
              problem,
            })),
            chain,
            links,
            aligned,
            bill,
            outcomes: Object.fromEntries(
              Object.entries(outcomes).map(([k, o]) => [
                k,
                { ready: o.ready, ms: o.ms, tokens: o.tokens, checks: o.checks.map((x) => x.correct) },
              ]),
            ),
            transfer: result,
            readback,
            patrol,
          }),
        )
      }
    } catch {
      console.error('DSH live test unavailable. Check the installed adapter and selected profile.')
      process.exitCode = 1
    } finally {
      await p?.close()
    }
  }
}
