import { z } from 'zod'
import { Sync } from '../client/sync.js'
import type { Personal } from '../client/local.js'
import { Methods, identify, intranet, pluginVersion, serviceRoot, report } from './service.js'
import { Bundles, Updates, fetchBytes, type Installer } from './update.js'
export const commands = [
  z.strictObject({ op: z.literal('probe'), url: z.string().max(512) }),
  z.strictObject({
    op: z.literal('connect'),
    url: z.string().max(512),
    team: z.uuid(),
    transfer: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal('reviewReport'),
    accept: z.boolean(),
    id: z.uuid(),
    revision: z.int().positive(),
  }),
  z.strictObject({ op: z.literal('update') }),
] as const
type Runtime = { tools: { register: (tool: object) => unknown }; get?: (name: string) => unknown }
export class Connection {
  sync: Sync
  private peer?: Methods
  private bundles?: Bundles
  private engines?: Updates
  private checking?: Promise<void>
  private next = 0
  private checkingMcp = false
  private discoveryFailed = false
  private controller = new AbortController()
  private refreshAt = 0
  private tested?: { url: string; team: string; until: number }
  private update = { state: 'unknown', version: '' }
  private closed = false
  private switching = false
  private installing = false
  pending?: { data: z.infer<typeof report>; session: string }
  readonly preset: string
  constructor(
    private ctx: Runtime,
    private local: Personal,
    dir: string,
    url: string,
    key: string | undefined,
    private ready: () => boolean,
    private reset: () => void,
  ) {
    this.preset = serviceRoot(url)
    this.sync = new Sync(local, local.value('service') || this.preset)
    if (key) {
      this.bundles = new Bundles(key, dir, pluginVersion)
      this.engines = new Updates(key, dir, pluginVersion)
    } else this.update.state = 'unsigned'
  }
  status() {
    return {
      url: this.sync.endpoint,
      preset: this.preset,
      custom: !!this.local.value('service'),
      version: pluginVersion,
      tools: this.peer?.tools.map((t) => t.name) ?? [],
      mcp: !this.sync.online
        ? 'offline'
        : this.checkingMcp
          ? 'checking'
          : this.discoveryFailed
            ? 'failed'
            : this.peer
              ? 'ready'
              : 'checking',
      mismatch: this.sync.mismatch,
      update: this.update,
      report: this.pending?.data,
      library: this.local.library.slice(0, 8),
      switching: this.switching,
    }
  }
  allowed(s: string) {
    return (
      !this.closed &&
      !this.switching &&
      this.ready() &&
      this.sync.online &&
      !this.sync.mismatch &&
      !this.local.privateMode(s) &&
      this.local.belongs(s)
    )
  }
  async probe(raw: string) {
    const found = await identify(this.local, raw)
    const peer = new Methods(found.url, found.team)
    try {
      const [tools, version] = await Promise.all([
        peer.discover().catch(() => []),
        this.bundles
          ?.inspect(found.url, (url, n) => fetchBytes(url, n, AbortSignal.timeout(4000)))
          .then((x) => x.version)
          .catch(() => ''),
      ])
      this.tested = { ...found, until: Date.now() + 120000 }
      return { ...found, tools, version }
    } finally {
      peer.close()
    }
  }
  private detach() {
    this.controller.abort()
    this.peer?.close()
    this.pending = undefined
    this.peer = undefined
    this.discoveryFailed = false
    this.local.cancelExtraction()
    this.reset()
  }
  async connect(a: { url: string; team: string; transfer?: boolean }) {
    if (
      this.switching ||
      this.installing ||
      this.closed ||
      !this.tested ||
      a.url !== this.tested.url ||
      a.team !== this.tested.team ||
      this.tested.until < Date.now()
    )
      throw Error('test first')
    this.switching = true
    try {
      const m = await identify(this.local, a.url)
      if (this.closed || m.team !== a.team || (m.changed && a.transfer === undefined))
        throw Error('confirm destination')
      const previous = this.sync.endpoint
      this.detach()
      await this.sync.finish()
      if (this.closed) throw Error('disposed')
      this.controller = new AbortController()
      try {
        this.local.bind(m.team, { url: m.url, transfer: a.transfer })
        this.sync = new Sync(this.local, m.url)
        this.tested = undefined
      } catch (err) {
        this.sync = new Sync(this.local, previous)
        throw err
      } finally {
        this.refreshAt = this.next = 0
        this.update = { state: this.bundles ? 'unknown' : 'unsigned', version: '' }
      }
    } finally {
      this.switching = false
    }
    await this.tick()
  }
  async review(id: string, revision: number, accept: boolean) {
    const p = this.pending
    if (!p || p.data.id !== id || p.data.revision !== revision) throw Error('no pending report')
    if (accept) {
      if (!this.allowed(p.session) || !this.peer) throw Error('unavailable')
      await this.peer.call('knowledge_report', p.data)
    }
    if (this.pending === p) this.pending = undefined
  }
  refreshTools() {
    this.refreshAt = 0
  }
  async tick() {
    const sync = this.sync
    if (this.closed || this.switching || !this.ready()) return
    try {
      await intranet(sync.endpoint)
    } catch {
      if (!this.closed && sync === this.sync) sync.offline()
      return
    }
    if (this.closed || this.switching || sync !== this.sync || !this.ready()) return
    const stamp = this.local.value('epoch') + ':' + this.local.value('through')
    await sync.run()
    if (this.closed || this.switching || sync !== this.sync) return
    if (stamp !== this.local.value('epoch') + ':' + this.local.value('through')) this.reset()
    if (!sync.online) {
      if (sync.mismatch) {
        this.peer?.close()
        this.peer = undefined
        this.pending = undefined
        this.reset()
      }
      return
    }
    if (!this.checkingMcp && (!this.peer || Date.now() >= this.refreshAt)) {
      this.checkingMcp = true
      const next = new Methods(sync.endpoint, this.local.library)
      try {
        await next.discover()
        if (this.closed || sync !== this.sync || this.switching) {
          next.close()
          return
        }
        this.peer?.close()
        this.peer = undefined
        next.register(
          this.ctx.tools,
          (s) => this.peer === next && this.allowed(s),
          (data, session) => {
            if (!this.pending) this.pending = { data, session }
          },
        )
        this.peer = next
        this.discoveryFailed = false
        this.refreshAt = Date.now() + 300000
      } catch {
        if (!this.closed && sync === this.sync) {
          this.discoveryFailed = true
          this.peer?.close()
          this.peer = undefined
        }
        next.close()
      } finally {
        this.checkingMcp = false
      }
    }
    if (Date.now() >= this.next) void this.upgrade()
  }
  upgrade() {
    if (!this.bundles || this.closed || this.switching || !this.sync.online) return
    if (this.checking) return this.checking
    this.next = Date.now() + 21600000
    const sync = this.sync,
      signal = this.controller.signal,
      base = sync.endpoint
    const valid = () =>
      !signal.aborted && !this.switching && sync === this.sync && sync.online && !this.closed
    const download = (url: string, n: number) => fetchBytes(url, n, signal)
    const install = async (path: string) => {
      if (!valid()) throw Error('address changed')
      this.installing = true
      try {
        return await (this.ctx.get!('pluginManager') as Installer).installBundle(path)
      } finally {
        this.installing = false
      }
    }
    const check = async () => {
      let status = { state: 'unavailable', version: '' }
      try {
        const manager = this.ctx.get?.('pluginManager') as Installer | undefined
        status = await this.bundles!.install(
          base,
          manager?.installBundle ? { installBundle: install } : undefined,
          valid,
          download,
        )
      } catch {
        this.next = Date.now() + 600000
      }
      if (!valid()) return
      if (['current', 'unavailable'].includes(status.state)) {
        const staged = await this.engines?.stage(base, download).catch(() => false)
        if (staged) status = { state: 'engine', version: '' }
      }
      if (valid() && !(this.update.state === 'engine' && status.state !== 'restart')) this.update = status
    }
    return (this.checking = check().finally(() => {
      this.checking = undefined
    }))
  }
  async close() {
    this.closed = true
    this.detach()
    await this.sync.finish()
  }
}
