import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { intranet } from '../shared/intranet.js'
import { checkUrl } from '../shared/method.js'

// Only the server operator controls the optional Agent. Credentials never travel
// through the local command queue, public HTTP routes, MCP, or diagnostics.
const config = z.strictObject({ url: z.string().min(1), model: z.string().trim().min(1).max(200) })
export async function serverAgent(env: NodeJS.ProcessEnv = process.env) {
  const file = env.SYNAP_AGENT_CONFIG
  if (!file && !env.SYNAP_MODEL_URL && !env.SYNAP_MODEL) return null
  const agent = config.parse(
    file ? JSON.parse(readFileSync(file, 'utf8')) : { url: env.SYNAP_MODEL_URL, model: env.SYNAP_MODEL },
  )
  const url = checkUrl(agent.url)
  await intranet(url)
  return { url, model: agent.model, key: env.SYNAP_MODEL_KEY }
}
let state: 'off' | 'ready' | 'unavailable' = 'off'
export async function loadAgent() {
  try {
    const agent = await serverAgent()
    state = agent ? 'ready' : 'off'
    return agent
  } catch {
    state = 'unavailable'
    console.error('Server Agent configuration unavailable. Check the intranet endpoint and restart to retry.')
    return null
  }
}
export const agentStatus = () => ({
  state,
  source: process.env.SYNAP_AGENT_CONFIG ? 'file' : 'environment',
  tasks: ['audit', 'discovery', 'claimConsistency', 'exploration', 'candidateReview', 'senseReview'],
  publication: 'direct',
  restartRequiredForChanges: true,
})
