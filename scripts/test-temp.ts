import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { hostname } from 'node:os'
import { basename, join, resolve } from 'node:path'

const tmp = resolve(import.meta.dirname, '../tmp')
const marker = '.synap-test'
const owner = (name: string) => JSON.stringify([hostname(), name])

function remove(dir: string) {
  const tag = join(dir, marker)
  const data = join(dir, 'data')
  if (
    realpathSync.native(dir) !== dir ||
    !lstatSync(tag).isFile() ||
    readFileSync(tag, 'utf8') !== owner(basename(dir)) ||
    !lstatSync(data).isDirectory() ||
    realpathSync.native(data) !== data
  )
    throw Error('Refusing to remove an unowned test directory')
  // Keep the owner marker if an open database prevents cleanup on Windows.
  rmSync(data, { recursive: true, maxRetries: 3 })
  unlinkSync(tag)
  rmdirSync(dir)
}

// A worker killed before teardown leaves a marked directory. Never infer liveness from age.
function reapInterruptedRuns() {
  for (const entry of readdirSync(tmp, { withFileTypes: true })) {
    const match = /^synap-run-([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(entry.name)
    if (!match || !entry.isDirectory() || entry.isSymbolicLink()) continue
    try {
      process.kill(Number(match[1]), 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') continue
      try {
        remove(join(tmp, entry.name))
      } catch {
        // Missing marker, another worker won the race, or a file is still locked.
      }
    }
  }
}

export function testWorkspace() {
  mkdirSync(tmp, { recursive: true })
  if (lstatSync(tmp).isSymbolicLink() || realpathSync.native(tmp) !== tmp)
    throw Error('Expected a local repository tmp directory')
  reapInterruptedRuns()
  const dir = mkdtempSync(join(tmp, `synap-run-${process.pid}-`))
  const path = join(dir, 'data')
  mkdirSync(path)
  writeFileSync(join(dir, marker), owner(basename(dir)), { flag: 'wx' })
  const dispose = () => remove(dir)
  return { path, remove: dispose, [Symbol.dispose]: dispose }
}
