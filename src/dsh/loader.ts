import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { Updates } from './update.js'
import type { attach } from './host.js'
export const name = 'dsh-synap'
export const inject = ['sessions', 'sessionQuery', 'connection', 'systemPrompt', 'llm', 'tools']
export async function apply(ctx: Parameters<typeof attach>[0]) {
  const config = JSON.parse(readFileSync(new URL('./deployment.json', import.meta.url), 'utf8'))
  const dir = process.env.SYNAP_HOME || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'synap')
  const url = process.env.SYNAP_URL || config.url
  const start = (engine: { attach: typeof attach }) =>
    ctx.effect(() => engine.attach(ctx, dir, url), 'synap: client')
  if (config.publicKey) {
    try {
      const updates = new Updates(config.publicKey, dir)
      const active = await updates.activate(start)
      ctx.effect(() => {
        const run = () => {
          void updates.stage(config.url).catch(() => {})
        }
        const timer = setInterval(run, 6 * 3600000)
        timer.unref()
        run()
        return () => clearInterval(timer)
      }, 'synap: signed engine updates')
      if (active) return
    } catch {
      console.warn('Synap: using bundled engine')
    }
  }
  start(await import(new URL('./engine.mjs', import.meta.url).href))
}
