import { cpSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createPublicKey } from 'node:crypto'
import { checkUrl } from '../dist/shared/method.js'
const info = JSON.parse(readFileSync('plugin/package.json'))
const release = 'release/v' + info.version
mkdirSync(release, { recursive: true })
mkdirSync('.work', { recursive: true })
const dir = mkdtempSync('.work/package-')
for (const f of ['package.json', ...info.files]) cpSync('plugin/' + f, dir + '/' + f)
const url = checkUrl(process.env.SYNAP_PACKAGE_URL || 'https://synap.internal')
let publicKey
if (process.env.SYNAP_PACKAGE_KEY) {
  const key = createPublicKey(readFileSync(process.env.SYNAP_PACKAGE_KEY))
  if (key.asymmetricKeyType !== 'ed25519') throw Error('Ed25519 required')
  publicKey = key.export({ format: 'pem', type: 'spki' })
}
writeFileSync(dir + '/deployment.json', JSON.stringify({ url, publicKey }))
const r = spawnSync(
  process.execPath,
  [process.env.npm_execpath, 'pack', './' + dir, '--pack-destination', release, '--ignore-scripts'],
  { stdio: 'inherit' },
)
process.exitCode = r.status ?? 1
