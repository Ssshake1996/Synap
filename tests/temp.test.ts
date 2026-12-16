import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { testWorkspace } from '../scripts/test-temp.js'
import { testDir } from './temp.js'

const tmp = resolve(import.meta.dirname, '../tmp')

function runWorker(mode: 'pass' | 'fail' | 'interrupt') {
  const record = join(testDir(), 'path')
  const { NODE_TEST_CONTEXT, ...env } = process.env
  const script = `
    import { test } from 'node:test'
    import { writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    import { testDir } from '${new URL('./temp.ts', import.meta.url).href}'
    test('temporary database', () => {
      const path = testDir()
      writeFileSync(join(path, 'test.sqlite'), 'fixture')
      writeFileSync(process.env.RECORD, path)
      if (process.env.MODE === 'interrupt') process.exit(17)
      if (process.env.MODE === 'fail') throw Error('intentional test failure')
    })
  `
  const result = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: import.meta.dirname,
    env: { ...env, RECORD: record, MODE: mode },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000,
  })
  assert.equal(result.status, { pass: 0, fail: 1, interrupt: 17 }[mode], result.stderr)
  const dir = readFileSync(record, 'utf8')
  const run = dirname(dirname(dir))
  assert.equal(dirname(run), tmp)
  return { run, pid: result.pid }
}

test('repository test directories are removed after passing and failing tests', () => {
  for (const mode of ['pass', 'fail'] as const) assert(!existsSync(runWorker(mode).run))
})

test('the next run reclaims an interrupted worker but preserves active and unmarked directories', () => {
  using active = testWorkspace()
  const { run, pid } = runWorker('interrupt')
  assert(existsSync(run))
  using other = mkdtempDisposableSync(join(tmp, `synap-run-${pid}-`))
  const file = join(other.path, 'unrelated')
  writeFileSync(file, 'keep')
  using next = testWorkspace()
  assert(!existsSync(run))
  assert(existsSync(active.path))
  assert(existsSync(next.path))
  assert.equal(readFileSync(file, 'utf8'), 'keep')
})
