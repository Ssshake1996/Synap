import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { methodSchema, reason } from '../shared/method.js'
import { agentStatus } from './agent.js'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { relation } from '../shared/plan.js'
import { conceptDecision } from './concepts.js'
import { decision } from './relations.js'
import { Catalog } from './catalog.js'
import { effortReport } from '../shared/claims.js'
import { moderation } from './knowledge.js'
import { senseDecision } from './senses.js'
const command = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('knowledge'), value: moderation }),
  z.strictObject({ op: z.literal('sense'), value: senseDecision }),
  z.strictObject({ op: z.literal('senses'), name: z.string().min(1).max(128).optional() }),
  z.strictObject({ op: z.literal('stats') }),
  z.strictObject({ op: z.literal('patrol') }),
  z.strictObject({ op: z.literal('effort'), value: effortReport }),
  z.strictObject({ op: z.literal('inspect'), id: z.uuid() }),
  z.strictObject({ op: z.literal('suggest'), value: relation }),
  z.strictObject({ op: z.literal('family'), value: conceptDecision }),
  z.strictObject({ op: z.literal('decision'), value: decision }),
  z.strictObject({
    op: z.literal('restore'),
    id: z.uuid(),
    revision: z.int().positive(),
    from: z.int().positive(),
  }),
  z.strictObject({ op: z.literal('list') }),
  z.strictObject({ op: z.literal('history'), id: z.uuid() }),
  z.strictObject({ op: z.literal('agent') }),
  z.strictObject({
    op: z.literal('correct'),
    id: z.uuid(),
    revision: z.int().positive(),
    method: methodSchema,
  }),
  z.strictObject({ op: z.literal('flag'), id: z.uuid(), revision: z.int().positive(), reason }),
  z.strictObject({ op: z.enum(['keep', 'hide', 'delete']), id: z.uuid(), revision: z.int().positive() }),
])
export async function execute(db: Catalog, input: unknown) {
  const a = command.parse(input)
  if (a.op === 'knowledge') return db.claims.govern(a.value)
  if (a.op === 'sense') return db.claims.senses.decide(a.value)
  if (a.op === 'senses') return db.claims.senses.list(a.name)
  if (a.op === 'inspect') return db.get(a.id)
  if (a.op === 'suggest') return db.relations.suggest(a.value)
  if (a.op === 'family') return db.concepts.decide(a.value)
  if (a.op === 'decision') return db.relations.decide(a.value)
  if (a.op === 'list') return db.queue()
  if (a.op === 'patrol')
    return {
      ...(await db.claims.explore.stats()),
      ...(await db.claims.patrol.status()),
      leads: await db.claims.leads.status(),
      senses: await db.claims.senses.status(),
    }
  if (a.op === 'effort') return db.claims.explore.effort(a.value)
  if (a.op === 'stats') return db.stats()
  if (a.op === 'restore') return db.restore(a.id, a.revision, a.from)
  if (a.op === 'history') return db.history(a.id)
  if (a.op === 'agent') return agentStatus()
  if (a.op === 'correct')
    return db.submit(
      { requestId: randomUUID(), method: a.method, base: { id: a.id, revision: a.revision } },
      '00000000-0000-4000-8000-000000000000',
      'operator',
    )
  if (a.op === 'flag') return db.report(a.id, a.revision, a.reason)
  await db.govern(a.id, a.op, a.revision)
  return 'ok'
}
// No HTTP management endpoint. This directory must be writable only by the operator account.
export async function listenLocal(db: Catalog, dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  for (const file of readdirSync(dir)
    .filter((x) => /^[a-f0-9-]{36}\.in$/.test(x))
    .slice(0, 8)) {
    const src = join(dir, file),
      dst = src.slice(0, -3) + '.out'
    let reply
    try {
      const obj = JSON.parse(readFileSync(src, 'utf8'))
      if (Date.now() - obj.created > 10000) throw Error('expired')
      reply = { ok: true, result: await execute(db, obj.command) }
    } catch {
      reply = { ok: false, error: 'expired, invalid or stale command' }
    }
    writeFileSync(dst + '.tmp', JSON.stringify(reply), { mode: 0o600 })
    renameSync(dst + '.tmp', dst)
    unlinkSync(src)
  }
}
export async function sendLocal(dir: string, input: unknown) {
  const file = join(dir, randomUUID())
  writeFileSync(file + '.tmp', JSON.stringify({ created: Date.now(), command: command.parse(input) }), {
    mode: 0o600,
  })
  renameSync(file + '.tmp', file + '.in')
  for (let i = 0; i < 120; i++) {
    if (existsSync(file + '.out')) {
      const reply = JSON.parse(readFileSync(file + '.out', 'utf8'))
      unlinkSync(file + '.out')
      if (!reply.ok) throw Error(reply.error)
      return reply.result
    }
    await wait(100)
  }
  throw Error('No reply. Check server and list before retrying.')
}
