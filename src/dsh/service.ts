import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { actions, checkUrl, problem, reason } from '../shared/method.js'
import { goals } from '../shared/plan.js'
import { serviceMeta, Sync } from '../client/sync.js'
import type { Personal } from '../client/local.js'

export const pluginVersion = '1.1.0-rc.3'
export function serviceRoot(input: string) {
  const raw = input.trim()
  if (
    !raw ||
    raw.length > 512 ||
    /[\\\s?#@%]/u.test(raw) ||
    !/^https?:\/\//i.test(raw) ||
    /\/\.{1,2}(?:\/|$)/.test(raw)
  )
    throw Error('invalid address')
  const root = checkUrl(raw)
    .replace(/\/+$/, '')
    .replace(/\/(mcp|v1|updates)$/i, '')
    .replace(/\/+$/, '')
  return checkUrl(root)
}
export function internal(ip: string) {
  if (isIP(ip) === 4) return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2[0-9]|3[01])\.|127\.0\.0\.1$)/.test(ip)
  return isIP(ip) === 6 && /^(?:::1$|f[cd][\da-f]{2}:)/i.test(ip)
}
export async function intranet(root: string) {
  const hostname = new URL(root).hostname.replace(/^\[|\]$/g, '')
  const ips = isIP(hostname) ? [hostname] : (await lookup(hostname, { all: true })).map((a) => a.address)
  if (!ips.length || !ips.every(internal)) throw Error('an internal address is required')
}

const id = z.uuid(),
  revision = z.int().positive()
export const report = z.strictObject({ id, revision, reason })
const schema: Record<string, z.ZodType> = {
  knowledge_search: z.strictObject({
    problem,
    actions: z
      .array(z.enum(Object.keys(actions) as [string, ...string[]]))
      .max(8)
      .optional(),
    limit: z.int().min(1).max(25).optional(),
  }),
  knowledge_get: z.strictObject({ id, revision: revision.optional() }),
  knowledge_related: z.strictObject({ id }),
  knowledge_plan: goals,
  knowledge_hypotheses: z.strictObject({ problem }),
  knowledge_report: report,
}
type Descriptor = { name: string; description: string; inputSchema: Record<string, unknown> }
const toolInfo = z.object({
  name: z.string(),
  description: z.string().max(4096),
  inputSchema: z.looseObject({ type: z.literal('object') }),
})
// Synap exposes a stateless Streamable HTTP endpoint. Never import third-party tools or
// forward conversational text, model-provided URLs, credentials or arbitrary metadata.
export class Methods {
  private abort = new AbortController()
  private remove: (() => unknown)[] = []
  tools: Descriptor[] = []
  constructor(
    readonly url: string,
    readonly team: string,
  ) {}
  close() {
    this.abort.abort()
    for (const dispose of this.remove.splice(0)) dispose()
    this.tools = []
  }
  async rpc(method: string, params?: unknown, signal?: AbortSignal) {
    const id = randomUUID(),
      protocol = '2025-11-25',
      notify = method.startsWith('notifications/')
    const r = await fetch(this.url + '/mcp', {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(4500), ...(signal ? [signal] : [])]),
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'x-synap-team': this.team,
        ...(method === 'initialize' ? {} : { 'mcp-protocol-version': protocol }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: notify ? undefined : id, method, params }),
    })
    if (!r.ok) throw Error('MCP unavailable')
    if (notify) {
      await r.body?.cancel()
      return
    }
    const sse = r.headers.get('content-type')?.includes('text/event-stream'),
      reader = r.body?.getReader()
    if (!reader) throw Error('empty result')
    const decoder = new TextDecoder()
    let pending = '',
      size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        size += value?.length ?? 0
        if (size > 1048576) throw Error('result too large')
        pending += decoder.decode(value, { stream: !done })
        const frames = sse ? pending.split(/\r?\n\r?\n/) : done ? [pending] : []
        if (sse) pending = frames.pop()!
        for (const frame of frames) {
          const str = sse
            ? frame
                .split(/\r?\n/)
                .filter((l) => l.startsWith('data:'))
                .map((l) => l.slice(5).trimStart())
                .join('\n')
            : frame
          if (!str) continue
          const data = JSON.parse(str)
          if (data.id !== id || data.jsonrpc !== '2.0') continue
          if (data.error || !data.result || data.result.isError) throw Error('tool unavailable')
          this.abort.signal.throwIfAborted()
          return data.result
        }
        if (done) throw Error('missing reply')
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  async discover() {
    const hello = await this.rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'synap', version: pluginVersion },
    })
    if (
      hello.protocolVersion !== '2025-11-25' ||
      hello.serverInfo?.name !== 'synap' ||
      !hello.capabilities?.tools
    )
      throw Error('unexpected server')
    await this.rpc('notifications/initialized')
    const all = toolInfo
      .array()
      .max(32)
      .parse((await this.rpc('tools/list')).tools)
    const unique = new Map(all.filter((t) => Object.hasOwn(schema, t.name)).map((t) => [t.name, t]))
    if (!unique.has('knowledge_search')) throw Error('no search')
    this.tools = [...unique.values()]
    return this.tools.map((t) => t.name)
  }
  async call(name: string, args: unknown, signal?: AbortSignal) {
    if (!this.tools.some((t) => t.name === name)) throw Error('unavailable tool')
    return (await this.rpc('tools/call', { name, arguments: schema[name].parse(args) }, signal))
      .structuredContent
  }
  register(
    runtime: { register: (tool: object) => unknown },
    allowed: (s: string) => boolean,
    confirm: (r: z.infer<typeof report>, s: string) => void,
  ) {
    for (const tool of this.tools) {
      const dispose = runtime.register({
        name: 'mcp__synap__' + tool.name,
        description:
          tool.description + (tool.name === 'knowledge_report' ? ' 须由成员在 Synap 面板确认后才发送。' : ''),
        parameters: tool.inputSchema,
        output: {
          schema: { type: 'object', additionalProperties: true },
          render: (_: unknown, r: unknown) => [{ type: 'text', text: JSON.stringify(r) }],
        },
        execute: async (args: unknown, exec: any) => {
          const s = exec?.agent?.session?.id
          if (!s || this.abort.signal.aborted || !allowed(s)) return { state: 'unavailable' }
          try {
            if (tool.name === 'knowledge_report') {
              confirm(report.parse(args), s)
              return { state: 'awaiting_confirmation' }
            }
            const result = await this.call(tool.name, args, exec.signal)
            return allowed(s) && !this.abort.signal.aborted ? result : { state: 'unavailable' }
          } catch {
            return { state: 'unavailable' }
          }
        },
      })
      if (typeof dispose === 'function') this.remove.push(dispose as () => unknown)
    }
  }
}
export async function identify(local: Personal, raw: string) {
  const url = serviceRoot(raw)
  await intranet(url)
  const probe = new Sync(local, url)
  try {
    const meta = serviceMeta.parse(await probe.request('bootstrap', undefined, 4000))
    return { url, team: meta.teamId, changed: !!local.library && local.library !== meta.teamId }
  } finally {
    probe.stop()
  }
}
