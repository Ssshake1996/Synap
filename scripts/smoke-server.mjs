import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { randomInt } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { testWorkspace } from './test-temp.ts'
const listen = async (s) => {
  // Some Windows hosts assign low ephemeral ports that Fetch rejects as "bad port".
  for (let attempt = 0; ; attempt++) {
    try {
      s.listen(randomInt(49152, 65536), '127.0.0.1')
      await once(s, 'listening')
      return s.address().port
    } catch (e) {
      if (attempt >= 9 || !['EADDRINUSE', 'EACCES'].includes(e.code)) throw e
    }
  }
}
const tmp = createServer()
const port = await listen(tmp)
tmp.close()
const host = 'http://127.0.0.1:' + port
const cli = (args) => {
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true, timeout: 18000 })
  if (r.status) throw Error(r.stderr.slice(-300))
  return r.stdout
}
const fire = async () => {
  const worker = fork('dist/server/main.js', [], {
    env: { ...process.env, PORT: String(port) },
    windowsHide: true,
    silent: true,
  })
  let error = ''
  worker.stderr.on('data', (b) => (error += String(b).slice(-320)))
  const exit = once(worker, 'exit')
  try {
    let ready
    for (let n = 0; n < 120; n++) {
      if (worker.exitCode !== null) throw Error(error)
      try {
        ready = await (await fetch(host + '/health')).json()
        break
      } catch {
        await wait(100)
      }
    }
    assert.deepEqual(ready, { ok: true, version: process.env.EXPECTED_VERSION })
    const meta = await (await fetch(host + '/v2/bootstrap')).json()
    assert.equal(meta.cursor, 0)
    const diagnostic = ['dist/server/doctor.js', '--url', host]
    const report = JSON.parse(cli(diagnostic))
    assert.deepEqual(
      [report.ok, report.tools, report.team, report.directPublication, report.updates],
      [true, 6, meta.teamId.slice(0, 8), true, 'not_checked'],
    )
    for (const [stage, flags] of [
      ['library', ['--team', report.team === 'aaaaaaaa' ? 'bbbbbbbb' : 'aaaaaaaa']],
      ['manifest', ['--updates']],
      ['arguments', ['--team', 'invalid']],
    ]) {
      const probe = spawnSync(process.execPath, [...diagnostic, ...flags], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 18000,
      })
      assert.equal(probe.status, 1)
      assert.equal(JSON.parse(probe.stdout).stage, stage)
      assert(!probe.stdout.includes(host))
    }
    assert.equal((await (await fetch(host + '/v2/bootstrap')).json()).cursor, 0)
    const plan = await (
      await fetch(host + '/v2/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goals: [{ problem: 'order', when: 'waitFails' }] }),
      })
    ).json()
    assert.equal(plan.paths[0].reason, 'missing')
    assert.equal((await fetch(host + '/v2/admin', { method: 'POST' })).status, 404)
    JSON.parse(cli(['dist/server/admin.js', 'stats']))
    assert.equal(JSON.parse(cli(['dist/server/admin.js', 'agent'])).publication, 'direct')
    assert.equal(JSON.parse(cli(['dist/server/admin.js', 'list'])).pending.length, 0)
    const { operatorServer } = await import(pathToFileURL(resolve('dist/server/console.js')).href)
    const local = operatorServer(process.env.SYNAP_DATA || 'var', 'smoke-only')
    try {
      const ui = 'http://127.0.0.1:' + (await listen(local))
      assert.equal((await fetch(ui + '/')).status, 200)
      const dash = await fetch(ui + '/operator', {
        method: 'POST',
        headers: { 'x-synap-operator': 'smoke-only', 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'dashboard' }),
      })
      assert.equal(dash.status, 200)
      assert.equal((await dash.json()).result.queue.pending.length, 0)
    } finally {
      local.closeAllConnections()
      local.close()
    }
    return { teamId: meta.teamId, epoch: meta.epoch }
  } finally {
    if (worker.connected) worker.send('stop')
    assert.equal((await exit)[0], 0)
  }
}
using workspace = testWorkspace()
const data = join(workspace.path, 'var')
const backup = join(workspace.path, 'cold-check')
process.env.SYNAP_DATA = data
const original = await fire()
assert.deepEqual(original, await fire())
cli(['ops/backup.mjs', 'save', backup])
cli(['ops/backup.mjs', 'verify', backup])
process.env.SYNAP_DATA = join(workspace.path, 'restored-data')
cli(['ops/backup.mjs', 'restore', backup, join(data, 'governance')])
const restored = await fire()
assert.equal(restored.teamId, original.teamId)
assert.notEqual(restored.epoch, original.epoch)
console.log('server offline install, diagnostics, plan, CLI, console, restart, backup and restore OK')
