import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createPrivateKey, sign, createHash } from 'node:crypto'
const version = Number(process.argv[2])
if (!process.env.SYNAP_SIGNING_KEY || !Number.isSafeInteger(version) || version <= 1)
  throw Error('Set SYNAP_SIGNING_KEY to an offline key filename and pass an increasing integer version > 1')
const key = createPrivateKey(readFileSync(process.env.SYNAP_SIGNING_KEY))
if (key.asymmetricKeyType !== 'ed25519') throw Error('Ed25519 required')
const engine = readFileSync('plugin/engine.mjs'),
  sha256 = createHash('sha256').update(engine).digest('hex')
const payload = JSON.stringify({
  product: 'synap-client-v1',
  bundle: JSON.parse(readFileSync('plugin/package.json', 'utf8')).version,
  version,
  expires: Date.now() + 14 * 86400000,
  sha256,
})
const signature = sign(null, Buffer.from(payload), key).toString('base64')
mkdirSync('release/updates', { recursive: true })
writeFileSync('release/updates/' + sha256 + '.mjs', engine)
writeFileSync('release/updates/manifest.json', JSON.stringify({ payload, signature }))
