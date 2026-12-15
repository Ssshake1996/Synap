import { resolve } from 'node:path'
import { discoverWithModel, nominationModel } from './discovery.js'
import { embeddingProvider } from './embedding.js'
import { Catalog } from './catalog.js'
import { httpServer } from './http.js'
import { maintain } from './evolve.js'
import { auditWithModel, reviewWithModel } from './reviewer.js'
import { listenLocal } from './control.js'
const env = process.env
const root = resolve(env.SYNAP_DATA || 'var')
const interval = Math.max(5000, Number(env.SYNAP_REVIEW_MS || 60000))
const review =
  env.SYNAP_MODEL_URL && env.SYNAP_MODEL
    ? reviewWithModel(env.SYNAP_MODEL_URL, env.SYNAP_MODEL, env.SYNAP_MODEL_KEY)
    : null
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
    review ? 'periodic model review' : 'local operator review only',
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
if (embedding) repeat(() => db.semantics.index(), 15000)
repeat(() => db.relations.discover(), Math.max(60000, interval))
if (review) {
  const nominate = nominationModel(env.SYNAP_MODEL_URL!, env.SYNAP_MODEL!, env.SYNAP_MODEL_KEY)
  repeat(() => discoverWithModel(db, nominate), Math.max(interval, 60000))
  const audit = auditWithModel(env.SYNAP_MODEL_URL!, env.SYNAP_MODEL!, env.SYNAP_MODEL_KEY)
  repeat(async () => {
    await db.process(review, Math.min(100, Math.max(1, Number(env.SYNAP_CANDIDATE_BATCH || 12))))
    await maintain(db, audit, Math.min(100, Math.max(1, Number(env.SYNAP_REVIEW_BATCH || 8))))
  }, interval)
}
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
