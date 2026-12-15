import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createPrivateKey, createHash, sign, verify, createPublicKey } from 'node:crypto'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
const { version } = JSON.parse(readFileSync('plugin/package.json', 'utf8'))
const input = process.argv[2] || join('release', 'v' + version, 'dsh-synap-' + version + '.tgz')
const key = process.env.SYNAP_SIGNING_KEY
  ? createPrivateKey(readFileSync(process.env.SYNAP_SIGNING_KEY))
  : createPrivateKey({
      key: Buffer.from(readFileSync(0, 'utf8').trim(), 'base64'),
      format: 'der',
      type: 'pkcs8',
    })
const pub = createPublicKey(readFileSync(process.env.SYNAP_PACKAGE_KEY || 'scripts/update-key.pub'))
if (key.asymmetricKeyType !== 'ed25519' || pub.asymmetricKeyType !== 'ed25519')
  throw Error('Ed25519 required')
const entry = (name) => {
  const r = spawnSync('tar', ['-xOf', input, 'package/' + name], { encoding: 'utf8' })
  if (r.status !== 0) throw Error('package entry missing')
  return JSON.parse(r.stdout)
}
const pkg = entry('package.json'),
  config = entry('deployment.json')
if (
  pkg.name !== 'dsh-synap' ||
  pkg.version !== version ||
  config.publicKey !== pub.export({ format: 'pem', type: 'spki' })
)
  throw Error('check version and pinned key')
const bytes = readFileSync(input),
  sha256 = createHash('sha256').update(bytes).digest('hex')
const payload = JSON.stringify({ product: 'dsh-synap', version, expires: Date.now() + 90 * 86400000, sha256 })
const signature = sign(null, Buffer.from(payload), key)
if (!verify(null, Buffer.from(payload), pub, signature)) throw Error('wrong key')
const dir = process.argv[3] || 'release/updates'
mkdirSync(dir, { recursive: true })
writeFileSync(join(dir, sha256 + '.tgz'), bytes)
writeFileSync(join(dir, 'plugin.json'), JSON.stringify({ payload, signature: signature.toString('base64') }))
console.log('Signed', version, sha256)
