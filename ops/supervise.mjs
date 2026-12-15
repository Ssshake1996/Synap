import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
let stop = false,
  child,
  failures = 0
const shutdown = () => {
  stop = true
  child?.send?.('stop')
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
while (!stop) {
  const start = Date.now()
  child = spawn(process.execPath, ['dist/server/main.js'], {
    cwd: root,
    stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    windowsHide: true,
  })
  const [code] = await once(child, 'exit')
  child = undefined
  if (stop || code === 0) break
  failures = Date.now() - start >= 60000 ? 0 : failures + 1
  const delayMs = Math.min(60000, 1000 * 2 ** Math.min(6, failures))
  console.error('Synap exited. Retrying in', delayMs, 'ms')
  await delay(delayMs)
}
