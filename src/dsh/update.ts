import { createHash, createPublicKey, verify, randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
export const bundledVersion = 1
const digest = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const format = 'synap-client-v1'
type Info = { bundle?: string; product: string; version: number; expires: number; sha256: string }
type Manifest = { payload: string; signature: string }
function inspect(key: string, signed: Manifest, checking: boolean): Info {
  const publicKey = createPublicKey(key)
  if (
    publicKey.asymmetricKeyType !== 'ed25519' ||
    !verify(null, Buffer.from(signed.payload), publicKey, Buffer.from(signed.signature, 'base64'))
  )
    throw Error('bad signature')
  const m = JSON.parse(signed.payload)
  if (
    m.product !== format ||
    !Number.isSafeInteger(m.version) ||
    m.version <= bundledVersion ||
    !/^[0-9a-f]{64}$/.test(m.sha256) ||
    !Number.isSafeInteger(m.expires) ||
    (checking && m.expires < Date.now())
  )
    throw Error('incompatible or expired')
  return m
}
export async function fetchBytes(url: string, limit: number, signal?: AbortSignal) {
  const r = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]),
    cache: 'no-store',
  })
  if (!r.ok || !r.body) throw Error('update unavailable')
  const reader = r.body.getReader()
  const parts: Uint8Array[] = []
  let n = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      n += part.value.length
      if (n > limit) throw Error('update too large')
      parts.push(part.value)
    }
  } finally {
    await reader.cancel()
  }
  return Buffer.concat(parts)
}
type Slot = { highest: number; state: 'staged' | 'trial' | 'current' | 'failed'; manifest: Manifest }
export class Updates {
  private readonly pointer: string
  private readonly root: string
  constructor(
    private readonly key: string,
    dir: string,
    private version = '',
  ) {
    this.root = join(dir, 'engines', digest(key + version).slice(0, 24))
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    this.pointer = join(this.root, 'state.json')
  }
  private load(): Slot | undefined {
    if (!existsSync(this.pointer)) return
    const slot = JSON.parse(readFileSync(this.pointer, 'utf8'))
    if (slot.highest !== inspect(this.key, slot.manifest, false).version) throw Error('inconsistent state')
    return slot
  }
  private save(file: string, data: Buffer | string) {
    const tmp = file + '.' + randomUUID()
    writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, file)
  }
  private write(slot: Slot) {
    this.save(this.pointer, JSON.stringify(slot))
  }
  async stage(base: string, download = fetchBytes) {
    const manifest = JSON.parse((await download(base + '/updates/manifest.json', 8192)).toString())
    const m = inspect(this.key, manifest, true)
    if (this.version && m.bundle !== this.version) throw Error('wrong base version')
    if (m.version <= (this.load()?.highest ?? bundledVersion)) return false
    const body = await download(base + '/updates/' + m.sha256 + '.mjs', 4 * 1024 * 1024)
    if (digest(body) !== m.sha256) throw Error('corrupt engine')
    this.save(join(this.root, m.sha256 + '.mjs'), body)
    this.write({ manifest, highest: m.version, state: 'staged' })
    return true
  }
  // Expiry gates new deployments only. An installed verified engine must work during long outages.
  async activate(start: (engine: any) => void) {
    const slot = this.load()
    if (!slot || slot.state === 'failed') return false
    if (slot.state === 'trial') {
      this.write({ ...slot, state: 'failed' })
      return false
    }
    const m = inspect(this.key, slot.manifest, slot.state === 'staged')
    if (this.version && m.bundle !== this.version) throw Error('wrong base version')
    const file = join(this.root, m.sha256 + '.mjs')
    if (digest(readFileSync(file)) !== m.sha256) throw Error('corrupt engine')
    const trial = slot.state === 'staged'
    if (trial) this.write({ ...slot, state: 'trial' })
    try {
      const engine = await import(pathToFileURL(file).href)
      if (typeof engine.attach !== 'function') throw Error('invalid client')
      start(engine)
      if (trial)
        setTimeout(() => {
          try {
            const current = this.load()
            if (current?.highest === slot.highest && current.state === 'trial')
              this.write({ ...slot, state: 'current' })
          } catch {
            /* roll back on next launch */
          }
        }, 20000).unref()
      return true
    } catch {
      this.write({ ...slot, state: 'failed' })
      return false
    }
  }
}

function numbers(version: string) {
  const a = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})(?:-rc\.([1-9]\d{0,6}))?$/.exec(version)
  if (!a) throw Error('invalid release')
  return [Number(a[1]), Number(a[2]), Number(a[3]), Number(a[4] ?? Infinity)]
}
export function newer(version: string, current: string) {
  const next = numbers(version),
    old = numbers(current)
  for (let i = 0; i < 4; i++) if (next[i] !== old[i]) return next[i] > old[i]
  return false
}
export type Installer = { installBundle(path: string): Promise<{ application: string }> }
export class Bundles {
  constructor(
    private key: string,
    private dir: string,
    private current: string,
  ) {}
  async inspect(base: string, download = fetchBytes) {
    const raw = await download(base + '/updates/plugin.json', 8192)
    const { payload, signature } = JSON.parse(raw.toString())
    const pk = createPublicKey(this.key)
    if (
      pk.asymmetricKeyType !== 'ed25519' ||
      typeof payload !== 'string' ||
      !verify(null, Buffer.from(payload), pk, Buffer.from(signature, 'base64'))
    )
      throw Error('bad signature')
    const { product, version, expires, sha256 } = JSON.parse(payload)
    if (
      product !== 'dsh-synap' ||
      !Number.isSafeInteger(expires) ||
      expires <= Date.now() ||
      typeof version !== 'string' ||
      typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sha256)
    )
      throw Error('invalid package')
    return {
      version,
      sha256,
      expires,
      upgrade: newer(version, this.current) && (this.current.includes('-rc.') || !version.includes('-rc.')),
    }
  }
  async install(base: string, manager: Installer | undefined, valid: () => boolean, download = fetchBytes) {
    const info = await this.inspect(base, download)
    if (!info.upgrade) return { state: 'current', version: this.current }
    const version = info.version
    if (!manager) return { state: 'manual', version }
    const dir = join(this.dir, 'updates', digest(this.key).slice(0, 24)),
      lock = join(dir, 'accepted.json')
    if (existsSync(lock)) {
      const prior = JSON.parse(readFileSync(lock, 'utf8'))
      if (!newer(version, prior.version)) return { state: prior.state, version: prior.version }
    }
    const bytes = await download(base + '/updates/' + info.sha256 + '.tgz', 16 * 1024 * 1024)
    if (info.expires <= Date.now() || digest(bytes) !== info.sha256 || !valid())
      throw Error('invalid package or connection changed')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = join(dir, info.sha256 + '.tgz'),
      tmp = file + '.' + randomUUID()
    writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true })
    renameSync(tmp, file)
    const { application } = await manager.installBundle(file)
    if (!['applied', 'restart-required', 'cancelled', 'overridden'].includes(application))
      throw Error('install failed')
    const state = application === 'applied' || application === 'restart-required' ? 'restart' : application
    const partial = lock + '.' + randomUUID()
    writeFileSync(partial, JSON.stringify({ version, state }), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(partial, lock)
    return { state, version }
  }
}
