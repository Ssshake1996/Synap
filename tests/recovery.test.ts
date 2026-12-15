import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { Personal } from '../src/client/local.js'
import { validated } from '../src/client/observe.js'
import { repairAnswer } from '../src/client/recovery.js'
import { continuedObservation, missingConditions } from '../src/client/intent.js'
import { methodSchema, fp } from '../src/shared/method.js'
import { requestGoal } from '../src/shared/plan.js'
import { events, fixtures, replay, offline } from '../examples/replay.js'
const cache = fixtures[0]
const send = (l: Personal, ops: string[], s = 's') => {
  const offset = (l.seq(s) ?? -1) + 1
  for (const e of events({ ...cache, events: ops })) l.ingest(s, { ...e, seq: e.seq + offset })
}
test('A recovery needs both rechecks and preserves the ineffective attempt across a restart', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'synap-recovery-')), 'pending.sqlite')
  let local = new Personal(file)
  send(local, cache.events.slice(0, 5))
  await local.drain(offline)
  assert.equal(local.panel().stats.personal, 0)
  local.close()
  local = new Personal(file)
  send(local, ['ok'])
  assert.equal(local.panel().stats.pending, 1)
  assert.doesNotMatch(JSON.stringify(local.panel().pending), /repair:|[a-f0-9]{64}/)
  await local.drain(offline)
  assert.equal(local.panel().stats.sending, 1)
  const body = local.get("SELECT body FROM outbox WHERE kind='proposal'").body
  assert.doesNotMatch(body, /synthetic-object|started|value|subject|family|trace|[a-f0-9]{64}/)
  assert.deepEqual(JSON.parse(body).method.recovery, {
    ineffective: 'applyValue',
    correction: 'invalidateEntry',
  })
  send(local, ['ok'])
  await local.drain(offline)
  assert.equal(local.browse().stats.counts.extractions, 1)
  local.close()
})
test('Reject unsupported interventions, omitted or altered evidence, and a fabricated verification', async () => {
  const {
    cards: [m],
    inputs: [i],
  } = await replay(cache)
  const answer = { op: 'propose', evidence: [0, 1, 2, 3, 4, 5], method: m }
  assert.equal(fp(validated(i, answer).method!), fp(m))
  assert.throws(() => validated(i, { ...answer, evidence: [0, 1, 2, 3, 4] }))
  assert.throws(() => validated(i, { ...answer, evidence: [0, 3, 2, 1, 4, 5] }))
  assert.throws(() =>
    validated(i, { ...answer, method: { ...m, recovery: { ...m.recovery, ineffective: null } } }),
  )
  assert.throws(() => validated({ ...i, mode: undefined }, answer))
  assert.throws(() =>
    validated(
      {
        ...i,
        evidence: i.evidence.map((o, n) => (n === 4 ? { ...o, trace: { ...o.trace!, subject: 99 } } : o)),
      },
      answer,
    ),
  )
  assert.throws(() => methodSchema.parse({ ...m, verify: 'original' }))
  assert.throws(() => methodSchema.parse({ ...m, stop: 'unknown' }))
  assert.throws(() =>
    repairAnswer(i, { op: 'propose', evidence: [0, 1, 2, 3, 4, 5], recovery: { ...m.recovery, log: 'raw' } }),
  )
})
test('Confounds, changed treatment values, mismatched result identity and interrupted steps do not prove a repair', async () => {
  for (const mutate of ['interrupted', 'wrong-value', 'mismatched', 'missing-id', 'late-read', 'overlap']) {
    const p = new Personal(':memory:')
    const items = events(fixtures[3])
    if (mutate === 'interrupted') items[11].data.reason.kind = 'cancelled'
    if (mutate === 'wrong-value') {
      const row = items[5].data
      row.arguments = JSON.stringify({ ...JSON.parse(row.arguments), value: 8 })
    }
    if (mutate === 'mismatched') items[6].data.message.details = { id: 'different' }
    if (mutate === 'missing-id') items[10].data.message.content[0].text = '{"actual":1}'
    if (mutate === 'late-read') items[10].data.message.truncated = true
    if (mutate === 'overlap') {
      const one = items[9],
        two = items[13]
      items.splice(9, 6, one, two, items[10], items[14])
    }
    items.forEach((e, seq) => p.ingest('s', { ...e, seq }))
    await p.drain(offline)
    assert(
      !p.rows('SELECT card FROM issues WHERE card IS NOT NULL').some((r) => JSON.parse(r.card).recovery),
      mutate,
    )
    p.close()
  }
})
test('A late model completion loses to a fresh contradiction and privacy', async () => {
  for (const action of ['failure', 'private']) {
    const p = new Personal(':memory:')
    send(p, cache.events)
    await p.drain(async (...args) => {
      if (action === 'private') p.protect('s')
      else send(p, ['bad'])
      return offline(...args)
    })
    assert.equal(p.panel().stats.personal, 0)
    assert.equal(p.panel().stats.sending, 0)
    p.close()
  }
})
test('New failures suspend an identical local method, but only send a report for its published revision', async () => {
  const p = new Personal(':memory:')
  send(p, cache.events)
  await p.drain(offline)
  const card = JSON.parse(p.get('select card from issues where card is not null').card)
  const id = randomUUID()
  p.add({ id, revision: 4, method: card })
  send(p, ['bad'])
  assert.equal(p.panel().stats.sending, 0)
  assert.equal(p.panel().stats.personal, 1)
  send(p, ['bad', 'bad'])
  assert.equal(p.panel().stats.personal, 0)
  assert.equal(p.candidates('cache').length, 0)
  const reports = p.rows("select body from outbox where kind='report'")
  assert.equal(reports.length, 1)
  assert.deepEqual(JSON.parse(reports[0].body), { id, revision: 4, reason: 'evidence_lost' })
  p.close()
})
test('Multiple objects in a single topic use separate local windows and do not expose the bindings', async () => {
  const p = new Personal(':memory:')
  let seq = 0
  for (const f of [fixtures[0], fixtures[5]]) {
    for (const e of events(f)) p.ingest('s', { ...e, seq: seq++ })
  }
  assert.equal(p.panel().stats.pending, 1)
  const samples: string[] = []
  await p.drain(async (...args) => {
    samples.push(JSON.stringify(args[0]))
    return offline(...args)
  })
  assert.equal(samples.length, 2)
  assert.equal(samples[0], samples[1])
  assert.equal(p.panel().stats.personal, 1)
  assert.equal(p.panel().stats.sending, 1)
  p.close()
})
test('Follow-ups bind three versioned references and require an explicit observation', () => {
  assert.equal(continuedObservation('继续，已确认超过时限'), 'timeout')
  for (const text of [
    '继续，已确认没有超时',
    '继续，已确认未发生超时',
    '已确认超时',
    '可能已经超时，继续',
    '按上一步，实测未超过时限',
    '继续，已确认超时，已确认读回不一致',
  ])
    assert.equal(continuedObservation(text), undefined, text)
  assert.deepEqual(missingConditions('无法独立读回'), ['observe'])
  const ref = { id: randomUUID(), revision: 1 }
  const follow = { root: ref, at: ref, via: ref, when: 'timeout' }
  assert(requestGoal.safeParse({ problem: 'order', follow }).success)
  assert(!requestGoal.safeParse({ problem: 'order', follow: { ...follow, raw: 'text' } }).success)
  assert(!requestGoal.safeParse({ problem: 'order', follow: { ...follow, via: { id: ref.id } } }).success)
})
