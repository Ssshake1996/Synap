import { resolve } from 'node:path'
import { discoverWithModel, nominationModel } from './discovery.js'
import { embeddingProvider } from './embedding.js'
import { Catalog } from './catalog.js'
import { httpServer } from './http.js'
import { reviewLeads } from './leads.js'
import { reviewSenses } from './senses.js'
import { compareDeclarations } from './claim-patrol.js'
import { blindProposal } from './explore.js'
import { maintain } from './evolve.js'
import { auditWithModel } from './reviewer.js'
import { loadAgent } from './agent.js'
import { listenLocal } from './control.js'
const env = process.env
const root = resolve(env.SYNAP_DATA || 'var')
const interval = Math.max(5000, Number(env.SYNAP_REVIEW_MS || 60000))
const agent = await loadAgent()
const embedding =
  env.SYNAP_EMBED_URL && env.SYNAP_EMBED_MODEL
    ? embeddingProvider(
        env.SYNAP_EMBED_URL,
        env.SYNAP_EMBED_MODEL,
        Number(env.SYNAP_EMBED_DIM),
        env.SYNAP_EMBED_KEY,
        env.SYNAP_EMBED_VERSION,
      )
    : undefined
const db = await Catalog.open(root, env.DATABASE_URL, env.SYNAP_ARCHIVE, env.SYNAP_RESTORE === '1', embedding)
const http = httpServer(db, [
  'localhost',
  '127.0.0.1',
  '[::1]',
  ...(env.SYNAP_HOSTS || '').split(',').filter(Boolean),
])
const port = Number(env.PORT || 7437)
http.listen(port, '127.0.0.1', () =>
  console.log(
    'Synap ready on loopback',
    port,
    agent ? 'direct publication, server Agent enabled' : 'direct publication, server Agent disabled',
  ),
)
const running = new Set<Promise<unknown>>()
let stopping = false
function repeat(task: () => Promise<unknown>, ms: number) {
  const tick = () => {
    if (stopping) return
    const p = task()
      .catch(() => console.error('Synap worker failed, will retry'))
      .finally(() => {
        running.delete(p)
        if (!stopping) setTimeout(tick, ms).unref()
      })
    running.add(p)
  }
  tick()
}
repeat(() => listenLocal(db, resolve(root, 'operator')), 500)
if (embedding)
  repeat(async () => {
    await db.semantics.index()
    await db.claims.index()
  }, 15000)
repeat(() => db.relations.discover(), Math.max(60000, interval))
if (agent) {
  const nominate = nominationModel(agent.url, agent.model, agent.key)
  repeat(() => discoverWithModel(db, nominate), Math.max(interval, 60000))
}
const audit = agent && auditWithModel(agent.url, agent.model, agent.key)
const blind = agent ? blindProposal(agent.url, agent.model, agent.key) : undefined
const compare = agent && compareDeclarations(agent.url, agent.model, agent.key)
const inspectLead = agent && reviewLeads(agent.url, agent.model, agent.key)
const inspectSense = agent && reviewSenses(agent.url, agent.model, agent.key)
const senseBudget = Number(env.SYNAP_SENSE_REVIEWS_DAILY ?? 16)
const leadBudget = Number(env.SYNAP_LEAD_REVIEWS_DAILY ?? 16)
const reviews = Number(env.SYNAP_CLAIM_REVIEWS_DAILY ?? 16)
const daily = Number(env.SYNAP_EXPLORE_DAILY ?? 4)
const batch = Math.min(100, Math.max(1, Math.floor(Number(env.SYNAP_REVIEW_BATCH) || 8)))
let nextPatrol = 0
repeat(async () => {
  let reserved = 0
  if (Date.now() >= nextPatrol) {
    nextPatrol = Date.now() + 60000
    reserved += await db.claims.leads.run(leadBudget, inspectLead)
    if (batch > reserved) reserved += await db.claims.explore.run(daily, blind)
    if (compare && batch > reserved) reserved += await db.claims.patrol.run(reviews, compare)
    if (inspectSense && batch > reserved) reserved += await db.claims.senses.run(senseBudget, inspectSense)
  }
  if (audit && batch > reserved) await maintain(db, audit, batch - reserved)
}, interval)
async function stop() {
  if (stopping) return
  stopping = true
  await new Promise((r) => http.close(r))
  await Promise.allSettled(running)
  await db.store.close()
  if (process.connected) process.disconnect()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
if (process.send) {
  process.on('message', (message) => {
    if (message === 'stop') void stop()
  })
  process.on('disconnect', stop)
}
