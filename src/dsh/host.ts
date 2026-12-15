import { repairInstruction, repairAnswer } from '../client/recovery.js'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  instruction,
  statusInstruction,
  messageText,
  privateText,
  type Extract,
  type Event,
  type Route,
} from '../client/observe.js'
import { authorize, consent } from '../client/trial.js'
import { Personal } from '../client/local.js'
import { Sync } from '../client/sync.js'
import { classify, reason, problems, describe } from '../shared/method.js'

interface Session {
  id: string
  seq: number
  header?: { parentSession?: string }
  firstLiveSeq?: number
  requestHeader?(): { config: Route } | undefined
}
type Host = {
  on: (event: string, fn: (...a: any[]) => unknown, options?: object) => void
  effect: (fn: () => unknown, label: string) => void
  sessionQuery: {
    readEvent: (args: { sessionId: string; seq: number; after: number }) => Promise<{ events: Event[] }>
  }
  llm: {
    prepareCall: (
      config: Route & { maxTokens: number },
      signal: AbortSignal,
    ) => Promise<{ config: object; stream: (options: object) => AsyncIterable<any> }>
  }
  systemPrompt: { context: (provider: object) => unknown }
  tools: { register: (tool: object) => unknown }
  connection: { fetch: { register: (handler: object) => () => Promise<void> | void } }
}

export function hostModel(llm: Host['llm']): Extract {
  return async (input, route, signal) => {
    if (!route.provider || !route.model) throw Error('No active model route')
    const call = await llm.prepareCall({ ...route, maxTokens: 1300 }, signal)
    const messages = [
      {
        role: 'user',
        id: randomUUID(),
        source: { kind: 'synap-extraction' },
        content: [{ type: 'text', text: JSON.stringify(input) }],
      },
    ]
    let text = '',
      done = false
    for await (const chunk of call.stream({
      ...call.config,
      system:
        input.mode === 'recovery'
          ? repairInstruction
          : input.topic === 'toolStatus' && input.evidence.some((o) => o.role === 'tool')
            ? statusInstruction
            : instruction,
      messages,
      signal,
    })) {
      if (chunk.type === 'block-end' && chunk.block.type === 'text') text += chunk.block.text
      if (chunk.type === 'finish') done = chunk.reason.kind === 'stop'
    }
    if (!done) throw Error('incomplete model reply')
    const raw = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    )
    return input.mode === 'recovery' ? repairAnswer(input, raw) : raw
  }
}
export function attach(ctx: Host, dir: string, url: string) {
  const local = new Personal(join(dir, 'personal.sqlite'))
  const sync = new Sync(local, url)
  const extract = hostModel(ctx.llm)
  const context = new Map<string, string>()
  const active = new Set<string>()
  const catchingUp = new Map<string, Promise<void>>()
  const missing = new Map<string, number>()
  let closed = false,
    problem = false,
    task: Promise<void> | undefined,
    timer: ReturnType<typeof setTimeout> | undefined
  const work = async () => {
    for (const [id, through] of missing) recover(id, through)
    await Promise.allSettled(catchingUp.values())
    if (!active.size && !missing.size) await local.drain(extract)
    if (!closed && !missing.size) await sync.run()
  }
  const schedule = (delay = 20000) => {
    if (closed) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (task || closed) return
      task = work()
        .catch(() => {
          problem = true
        })
        .finally(() => {
          task = undefined
          schedule(sync.online ? 20000 + Math.random() * 6000 : 10000)
        })
    }, delay)
    timer.unref()
  }
  function register(session: Session, first: number) {
    local.register(session.id, first, session.header?.parentSession)
  }
  // Start at the install watermark. Re-open only the missing range of an already tracked session.
  function recover(id: string, through: number) {
    if (closed || through <= (local.seq(id) ?? -1)) return
    missing.set(id, Math.max(through, missing.get(id) ?? -1))
    if (catchingUp.has(id)) return
    const pending = (async () => {
      while (!closed) {
        const seq = local.seq(id)! + 1
        const last = missing.get(id)!
        if (seq > last) {
          missing.delete(id)
          return
        }
        const window = await ctx.sessionQuery.readEvent({
          sessionId: id,
          seq,
          after: Math.min(12, last - seq),
        })
        if (closed) return
        for (const e of window.events) if (e.seq >= seq && e.seq <= last) local.ingest(id, e)
        if (local.seq(id)! < seq) throw Error('incomplete replay')
      }
    })()
      .catch(() => {
        problem = true
      })
      .finally(() => {
        catchingUp.delete(id)
        if (!closed && (missing.get(id) ?? -1) > (local.seq(id) ?? -1)) schedule(5000)
      })
    catchingUp.set(id, pending)
  }
  ctx.on('session/created', (s: Session) => {
    register(s, s.seq)
    recover(s.id, s.seq - 1)
  })
  ctx.on('session/event', (s: Session, e: Event) => {
    if (closed) return
    try {
      if (local.seq(s.id) === undefined) register(s, e.seq)
      const route = s.requestHeader?.()?.config
      if (missing.has(s.id) || e.seq > local.seq(s.id)! + 1) recover(s.id, e.seq)
      else local.ingest(s.id, e, route ? { provider: route.provider, model: route.model } : undefined)
      if (e.type === 'turn/start') active.add(s.id)
      if (e.type === 'turn/end') {
        active.delete(s.id)
        context.delete(s.id)
        schedule(100)
      }
    } catch {
      problem = true
    }
  })
  ctx.on('session/disposed', (s: Session) => {
    active.delete(s.id)
    context.delete(s.id)
    sync.forget(s.id)
  })
  ctx.on('agent/pre-step', async ({ agent, messages, signal }: any, next: () => Promise<any>) => {
    const s = agent.session as Session
    try {
      if (!closed && s && !missing.has(s.id)) {
        const text = messages
          .filter((m: any) => m.source?.kind === 'user')
          .slice(-1)
          .map(messageText)
          .join('\n')
        if (text) {
          register(s, s.seq)
          context.delete(s.id)
          if (privateText(text)) local.protect(s.id)
          else {
            const hint = await sync.recall(s.id, text, 300, signal)
            if (hint && !closed && !signal.aborted && !local.privateMode(s.id)) context.set(s.id, hint)
          }
        }
      }
    } catch {
      problem = true
    }
    return next()
  })
  ctx.systemPrompt.context({
    name: 'synap-team-methods',
    order: 810,
    interpolate: false,
    text: ({ agent, scope }: any) => {
      const s = (agent || scope)?.session?.id
      return !closed && s && context.has(s) && !local.privateMode(s) ? context.get(s) : ''
    },
  })
  const schema = {
    type: 'object',
    properties: { problem: { type: 'string', enum: Object.keys(problems) } },
    required: ['problem'],
    additionalProperties: false,
  }
  ctx.tools.register({
    name: 'synap_methods',
    description: '按问题类别查询已发布团队方法，不传会话、个人事实或路径。',
    parameters: schema,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_: unknown, r: unknown) => [{ type: 'text', text: JSON.stringify(r) }],
    },
    execute: async (args: { problem: string }, execution: any) => {
      const s = execution.agent?.session?.id
      if (!s || closed || missing.has(s) || local.privateMode(s)) return { methods: [] }
      const topic = classify(args.problem)[0]
      if (!topic) return { methods: [] }
      try {
        return {
          methods: (await sync.find(topic))
            .slice(0, 3)
            .map((r) => ({ id: r.id, revision: r.revision, ...describe(r.method) })),
        }
      } catch {
        return { methods: [] }
      }
    },
  })
  const request = z.discriminatedUnion('op', [
    z.strictObject({ op: z.literal('read'), q: z.string().max(100), team: z.boolean().optional() }),
    z.strictObject({ op: z.literal('sync') }),
    z.strictObject({ op: z.literal('cancelTrial') }),
    z.strictObject({ op: z.enum(['authorize', 'consent']), id: z.uuid(), revision: z.int().positive() }),
    z.strictObject({ op: z.literal('private'), enabled: z.boolean() }),
    z.strictObject({ op: z.literal('report'), id: z.uuid(), revision: z.int().positive(), reason }),
  ])
  const remove = ctx.connection.fetch.register({
    path: '/api/synap/local',
    methods: ['POST'],
    requestBody: 'buffered',
    async fetch(req: Request) {
      try {
        if (closed || req.headers.get('x-synap-panel') !== '1') return new Response(null, { status: 403 })
        const a = request.parse(await req.json())
        if (a.op === 'cancelTrial') local.set('trial', '')
        if (['authorize', 'consent', 'report'].includes(a.op) && local.value('private') === '1')
          throw Error('private')
        if (a.op === 'authorize' || a.op === 'consent') {
          const ref = { id: a.id, revision: a.revision }
          if (a.op === 'authorize') authorize(local, ref)
          else consent(local, ref)
        }
        if (a.op === 'private') {
          local.toggle(a.enabled)
          context.clear()
        }
        if (a.op === 'report')
          await sync.request('report', { id: a.id, revision: a.revision, reason: a.reason })
        if (a.op === 'sync' && !missing.size) {
          await sync.run()
        }
        return Response.json(
          { online: sync.online, problem, ...local.panel(a.op === 'read' ? a.q : '') },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      } catch {
        return Response.json({ error: 'unavailable' }, { status: 400 })
      }
    },
  })
  schedule(30)
  return async () => {
    closed = true
    clearTimeout(timer)
    sync.stop()
    await remove()
    await task
    await Promise.allSettled(catchingUp.values())
    local.close()
  }
}
