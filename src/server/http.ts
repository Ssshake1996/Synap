import { createServer, type IncomingMessage } from 'node:http'
import { z } from 'zod'
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import {
  problem,
  problems,
  proposal,
  fingerprint,
  reason,
  render,
  describe,
  type Published,
  actions,
} from '../shared/method.js'
import { goals, verification, trial } from '../shared/plan.js'
import { Catalog, Refused } from './catalog.js'
const id = z.uuid(),
  rev = z.int().positive(),
  qtopic = z.strictObject({
    problem,
    actions: z
      .array(z.enum(Object.keys(actions) as [string, ...string[]]))
      .max(8)
      .default([]),
    limit: z.int().min(1).max(25).default(5),
  })
const flag = z.strictObject({ id, revision: rev, reason })
function tools(db: Catalog) {
  const m = new McpServer({ name: 'synap', version: '1.1.0-rc.3' })
  const result = (structuredContent: Record<string, unknown>, text?: string) => ({
    structuredContent,
    content: [{ type: 'text' as const, text: text || JSON.stringify(structuredContent) }],
  })
  const pretty = (r: Published) => r.id + ' v' + r.revision + ' · 待在当前环境验证\n' + render(r.method)
  m.registerTool(
    'knowledge_search',
    {
      description: '按通用问题类型检索方法，不传实例或原文。' + JSON.stringify(problems),
      inputSchema: qtopic,
    },
    async (a) => {
      const list = await db.search(a.problem, a.limit, a.actions)
      return result(
        { methods: list.map((r) => ({ ...r, ...describe(r.method) })) },
        list.map(pretty).join('\n\n') || '没有适用的已发布方法',
      )
    },
  )
  m.registerTool(
    'knowledge_get',
    {
      description: '按方法编号读取。旧版、已撤回和不存在的记录不返回正文。',
      inputSchema: z.strictObject({ id, revision: rev.optional() }),
    },
    async (a) => {
      const item = await db.get(a.id, a.revision)
      return item ? result({ item }, pretty(item)) : result({ state: 'unavailable' })
    },
  )
  m.registerTool(
    'knowledge_related',
    {
      description: '获取当前版本的条件、动作、验证边和同问题下的备选方法。',
      inputSchema: z.strictObject({ id }),
    },
    async (a) => result(await db.related(a.id)),
  )
  m.registerTool(
    'knowledge_report',
    { description: '提交复核请求，不提交实例，不能直接删除。', inputSchema: flag },
    async (a) => result(await db.report(a.id, a.revision, a.reason)),
  )
  m.registerTool(
    'knowledge_plan',
    {
      description:
        '一次查询至多三个问题。只传词典键，when 为实际观察。awaiting-observation 时复用原目标，follow 传 root、via、at 三个编号与修订对（首方法、第一条边、第二个方法）及第二个方法新观察的 when，支持的观察见 steps[].item.method.branches。返回受限建议、适用前提和停止原因，不授权操作。' +
        JSON.stringify(problems),
      inputSchema: goals,
    },
    async (a) => result(await db.planner.resolve(a)),
  )
  m.registerTool(
    'knowledge_hypotheses',
    {
      description: '列出尚未发布的可证伪试验假设。不能作为结论或自动执行。',
      inputSchema: z.strictObject({ problem }),
    },
    async (a) => result({ published: false, experiments: await db.relations.list(false, a.problem) }),
  )
  return m
}
async function body(req: IncomingMessage) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
    throw new Refused(415, 'json_required')
  let content = Buffer.alloc(0)
  for await (const chunk of req) {
    if (content.byteLength + chunk.length > 65536) throw new Refused(413, 'size')
    content = Buffer.concat([content, chunk])
  }
  try {
    return JSON.parse(content.toString('utf8'))
  } catch {
    throw new Refused(400, 'json')
  }
}
export function httpServer(db: Catalog, hosts = ['localhost', '127.0.0.1', '[::1]']) {
  const mcp = toNodeHandler(createMcpHandler(() => tools(db)))
  const quotas = new Map<string, number>()
  let minute = 0
  const grant = (key: string, max: number) => {
    const now = Math.floor(Date.now() / 60000)
    if (now !== minute) {
      minute = now
      quotas.clear()
    }
    const n = quotas.get(key) || 0
    if (n >= max) throw new Refused(429, 'slow_down')
    quotas.set(key, n + 1)
  }
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const reply = (status: number, val: unknown) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify(val))
    }
    try {
      const host = req.headers.host || '',
        origin = req.headers.origin
      if (
        !hosts.includes(host.replace(/:\d+$/, '').toLowerCase()) ||
        (origin !== undefined &&
          origin !== 'https://' + host &&
          !(hosts.slice(0, 3).includes(host.split(':')[0]) && origin === 'http://' + host))
      )
        throw new Refused(403, 'origin')
      const ip = req.socket.remoteAddress || '-'
      grant('all', 25000)
      grant(ip, 2500)
      const u = new URL(req.url || '/', 'http://localhost')
      if (
        req.method === 'POST' &&
        !/^\/(?:mcp|v1\/(?:check|proposals|plan|verify|hypotheses|trials|status|search|report))$/.test(
          u.pathname,
        )
      )
        throw new Refused(404, 'not_found')
      const payload = req.method === 'POST' ? await body(req) : undefined
      const expecting = req.headers['x-synap-team']
      if (expecting && expecting !== (await db.bootstrap()).teamId) throw new Refused(409, 'wrong_library')
      if (u.pathname === '/mcp') {
        if (!['POST', 'GET', 'DELETE'].includes(req.method || '')) throw new Refused(405, 'method')
        return await mcp(req, res, req.method === 'POST' ? payload : undefined)
      }
      let result: unknown
      const path = req.method + ' ' + u.pathname
      switch (path) {
        case 'GET /health':
          result = { ok: true, version: '1.1.0-rc.3' }
          break
        case 'GET /v1/bootstrap':
          result = await db.bootstrap()
          break
        case 'GET /v1/snapshot':
          result = await db.feed()
          break
        case 'GET /v1/changes':
          result = await db.feed(
            id.parse(u.searchParams.get('epoch')),
            z.coerce
              .number()
              .int()
              .nonnegative()
              .parse(u.searchParams.get('after') ?? -1),
            128,
            u.searchParams.get('cold') === '1',
          )
          break
        case 'POST /v1/check':
          result = await db.check(
            z.strictObject({ hashes: z.array(fingerprint).min(1).max(64) }).parse(payload).hashes,
          )
          break
        case 'POST /v1/proposals': {
          grant('write', 1000)
          grant('write:' + ip, 400)
          const a = z
            .strictObject({ installation: id, items: z.array(proposal).min(1).max(16) })
            .parse(payload)
          grant('client:' + a.installation, 60)
          const states = []
          for (const p of a.items)
            states.push({ request: p.requestId, ...(await db.submit(p, a.installation)) })
          result = states
          break
        }
        case 'POST /v1/plan':
          result = await db.planner.resolve(payload)
          break
        case 'POST /v1/verify':
          result = { current: await db.planner.current(verification.parse(payload)) }
          break
        case 'POST /v1/hypotheses': {
          const a = z.strictObject({ problem: problem.optional() }).parse(payload)
          result = await db.relations.list(false, a.problem)
          break
        }
        case 'POST /v1/trials': {
          grant('trial:' + ip, 60)
          result = await db.relations.vote(trial.parse(payload))
          break
        }
        case 'POST /v1/status': {
          const a = z.strictObject({ ids: z.array(id).max(64), requests: z.array(id).max(64) }).parse(payload)
          result = await db.status(a.ids, a.requests)
          break
        }
        case 'POST /v1/search': {
          const a = qtopic.parse(payload)
          result = await db.search(a.problem, a.limit, a.actions)
          break
        }
        case 'POST /v1/report': {
          const a = flag.parse(payload)
          result = await db.report(a.id, a.revision, a.reason)
          break
        }
        default:
          throw new Refused(404, 'unknown_route')
      }
      reply(200, result)
    } catch (e) {
      if (res.headersSent) {
        res.end()
        return
      }
      if (e instanceof Refused) reply(e.status, { error: e.tag })
      else if (e instanceof z.ZodError) reply(400, { error: 'invalid_fields' })
      else {
        console.error('Synap: request failed', e instanceof Error ? e.name : 'unknown')
        reply(500, { error: 'unavailable' })
      }
    }
  })
}
