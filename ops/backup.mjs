// Cold PGlite backup. Restore only into a new directory, with the latest
// independent ban archive. Never merge two clusters or copy operator commands.
import { createHash } from 'node:crypto'
import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
  existsSync,
  lstatSync,
  realpathSync,
} from 'node:fs'
import { join, resolve, relative, sep, isAbsolute } from 'node:path'
import { Catalog } from '../dist/server/catalog.js'
const [mode, folder, current] = process.argv.slice(2)
if (process.env.DATABASE_URL) throw Error('Use PostgreSQL backup tools for an external database.')
if (!['save', 'restore', 'verify'].includes(mode) || !folder)
  throw Error('save <new-folder> | verify <backup> | restore <backup> <current-governance-directory>')
const root = resolve(process.env.SYNAP_DATA || 'var')
const dir = resolve(folder)
const db = 'postgres',
  ledgers = ['permanent.jsonl', 'scoped-deletions.jsonl']
const hash = (data) => createHash('sha256').update(data).digest('hex')
function stopped(path) {
  if (!existsSync(join(path, db, 'PG_VERSION')) || existsSync(join(path, db, 'postmaster.pid')))
    throw Error('Expected a stopped PGlite database')
}
function files(path) {
  const result = {}
  function visit(folder) {
    if (lstatSync(join(path, folder)).isSymbolicLink()) throw Error('Links not allowed')
    for (const file of readdirSync(join(path, folder), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const name = join(folder, file.name)
      if (file.isDirectory()) visit(name)
      else if (file.isFile() && !file.isSymbolicLink())
        result[name.split(sep).join('/')] = hash(readFileSync(join(path, name)))
      else throw Error('Unexpected file type')
    }
  }
  visit(db)
  for (const ledger of ledgers) result[ledger] = hash(readFileSync(join(path, ledger)))
  return result
}
function fresh(src, dest) {
  if (existsSync(dest)) throw Error('Destination must be new')
  const rel = relative(src, dest)
  if (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
    throw Error('Choose a separate destination')
  mkdirSync(dest, { mode: 0o700 })
}
function copyCluster(src, dest, folder = db) {
  const path = join(src, folder)
  if (lstatSync(path).isSymbolicLink()) throw Error('No links allowed')
  mkdirSync(join(dest, folder), { mode: 0o700 })
  for (const f of readdirSync(path, { withFileTypes: true })) {
    const name = join(folder, f.name)
    if (f.isDirectory()) copyCluster(src, dest, name)
    else if (f.isFile() && !f.isSymbolicLink()) copyFileSync(join(src, name), join(dest, name))
    else throw Error('Invalid cluster entry')
  }
}
if (mode === 'save') {
  stopped(root)
  const source = resolve(process.env.SYNAP_ARCHIVE || join(root, 'governance'))
  const snapshots = ledgers.map((name) => [name, readFileSync(join(source, name))])
  fresh(root, dir)
  if (realpathSync(dir).startsWith(realpathSync(root) + sep)) throw Error('nested destination')
  copyCluster(root, dir)
  stopped(root)
  for (const [ledger, initial] of snapshots) {
    if (!initial.equals(readFileSync(join(source, ledger)))) throw Error('archive changed')
    writeFileSync(join(dir, ledger), initial, { mode: 0o600 })
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(files(dir)), { mode: 0o600 })
  console.log('Cold backup saved. Keep the live governance ledger separately.')
} else {
  stopped(dir)
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  const found = files(dir)
  if (
    Object.keys(found).length !== Object.keys(manifest).length ||
    Object.entries(found).some(([k, v]) => v !== manifest[k])
  )
    throw Error('Backup verification failed')
  if (mode === 'restore') {
    if (!current) throw Error('Provide the latest independent governance directory')
    const snapshots = ledgers.map((ledger) => {
      const latest = readFileSync(resolve(current, ledger))
      const prior = readFileSync(join(dir, ledger))
      if (!latest.subarray(0, prior.length).equals(prior)) throw Error('Ledger is older or divergent')
      return [ledger, latest]
    })
    fresh(dir, root)
    copyCluster(dir, root)
    const restored = join(root, 'governance')
    mkdirSync(restored, { mode: 0o700 })
    for (const [ledger, latest] of snapshots) writeFileSync(join(restored, ledger), latest, { mode: 0o600 })
    const catalog = await Catalog.open(root, undefined, restored, true)
    await catalog.store.close()
    console.log('Restored to a new epoch. Verify and mount the current governance ledger before serving.')
  } else console.log('All cold backup digests match.')
}
