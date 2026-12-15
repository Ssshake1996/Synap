import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, createHash } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Updates } from '../src/dsh/update.js'
test('Signed engine staging, tamper, expiry, replay, failed activation and unexpected exit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'synap-update-'))
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const pub = publicKey.export({ format: 'pem', type: 'spki' }) as string
  const updates = new Updates(pub, root)
  const code = Buffer.from('export function attach(){return 42}')
  function source(version: number, expires = Date.now() + 300000, bad = false, wrongKey = false) {
    const payload = JSON.stringify({
      version,
      product: 'synap-client-v1',
      expires,
      sha256: createHash('sha256').update(code).digest('hex'),
    })
    const signature = sign(
      null,
      Buffer.from(payload),
      wrongKey ? generateKeyPairSync('ed25519').privateKey : privateKey,
    ).toString('base64')
    return async (url: string) =>
      url.endsWith('.json')
        ? Buffer.from(JSON.stringify({ payload, signature }))
        : bad
          ? Buffer.from('bad')
          : code
  }
  await assert.rejects(() => updates.stage('demo', source(2, 0)))
  await assert.rejects(() => updates.stage('demo', source(2, undefined, true)))
  await assert.rejects(() => updates.stage('demo', source(2, undefined, false, true)))
  assert(await updates.stage('demo', source(4)))
  assert(!(await updates.stage('demo', source(3))))
  assert(
    !(await updates.activate(() => {
      throw Error('invalid engine')
    })),
  )
  assert(!(await updates.stage('demo', source(4))))
  assert(await updates.stage('demo', source(5)))
  let result = 0
  assert(
    await updates.activate((e) => {
      result = e.attach()
    }),
  )
  assert.equal(result, 42)
  assert(
    !(await new Updates(pub, root).activate(() => {
      throw Error('unhealthy must never reload')
    })),
  )
  assert(!(await updates.stage('demo', source(5))))
})
