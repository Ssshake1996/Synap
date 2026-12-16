import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { events, fixtures, offline } from '../examples/replay.js'
import { collect } from '../evals/pilot/collect.js'
import { replay } from '../evals/pilot/replay.js'
import { compare, summary, agree } from '../evals/pilot/score.js'
import { recoveryMethod, methodSchema } from '../src/shared/method.js'
import type { Event } from '../src/client/observe.js'

const example = events(fixtures.find((x) => x.id === 'stale-cache')!)
const make = (id: string, list: Event[], header = {}) =>
  [{ type: 'session', version: 4, id, cwd: 'synthetic-room', createdAt: 123, ...header }, ...list].map(
    (x) => JSON.stringify(x) + '\n',
  )
const opts = { from: 100, until: 500, limit: 10 }
test('pilot: native multi-frame copies, private versions, incomplete branches, and one stable order', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'synap-census-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const backups = join(root, 'old')
  mkdirSync(backups)
  function write(folder: string, id: string, list = example, header = {}) {
    writeFileSync(
      join(folder, id + '.jsonl.zstd'),
      Buffer.concat(make(id, list, header).map((x) => zstdCompressSync(x))),
    )
  }
  write(root, 'case')
  write(backups, 'case', example, { version: 3 })
  write(root, 'blocked')
  write(backups, 'blocked', [
    ...example,
    {
      type: 'user/message',
      seq: example.length,
      data: { source: { kind: 'user' }, content: [{ type: 'text', text: '仅本地' }] },
    },
  ])
  write(root, 'child', example, { parentSession: 'blocked' })
  write(root, 'truncated', example.slice(0, -1))
  write(root, 'future', example, { createdAt: 700 })
  write(root, 'misordered', example.slice(1))
  write(root, 'empty', [])
  const result = collect([root], opts)
  assert.equal(result.items.length, 1)
  assert.equal(result.counts.duplicates, 2)
  assert.equal(result.counts.protected, 1)
  assert.equal(result.counts.invalid, 1)
  assert.equal(result.counts.inProgress, 1)
  assert.equal(result.items[0].events.length, example.length)
  assert.equal(result.items[0].header.id, 'case')
  assert.equal(collect([root], { ...opts, from: 200 }).items.length, 0)
})

import { readFileSync, existsSync } from 'node:fs'
import { freeze, seal, execute, grade } from '../evals/pilot/batch.js'
import { statusControl, controls, cached } from '../evals/pilot/model.js'
import { labels } from '../evals/pilot/score.js'

const method = methodSchema.parse(
  recoveryMethod('cache', { ineffective: 'applyValue', correction: 'invalidateEntry' }),
)
const opportunity = { layer: 'recovery' as const, method, refs: [2, 6, 10, 14, 18, 22] }
const one = { id: 'S001', decision: 'rated' as const, opportunities: [opportunity] }
const lexical = methodSchema.parse({
  problem: 'toolStatus',
  preconditions: ['paired'],
  steps: ['pairCall', 'readHost', 'readBody', 'compareSignals'],
  branches: [{ when: 'textConflict', then: 'pause' }],
  verify: 'reconcile',
  stop: 'unknown',
})
const no = { op: 'none', method: null, evidence: [] }

test('pilot: real gates and source references, distinguish unsupported, rejected and missed windows', async () => {
  const run = await replay(example, offline)
  assert.equal(run.applied, 2)
  assert.equal(run.passed, 2)
  assert.equal(run.failed, 2)
  assert.deepEqual(run.windows.at(-1)!.refs, opportunity.refs)
  assert.equal(run.windows.at(-1)!.probes?.length, 5)
  assert(run.windows.at(-1)!.probes?.every((p) => p.rejected))
  assert.deepEqual(compare(run, [opportunity], ['supported']).missed, [])
  const skipped = await replay(example, async () => no)
  assert.equal(compare(skipped, [opportunity], []).missed[0].cause, 'abstained')
  const invalid = await replay(example, async () => ({ ...no, op: 'propose' }))
  assert.equal(invalid.deferred, 1)
  assert.equal(compare(invalid, [opportunity], []).missed[0].cause, 'invalid')
  const error = await replay(example, async () => {
    throw Error('synthetic error')
  })
  assert.equal(compare(error, [opportunity], []).missed[0].cause, 'error')
  const missing = await replay(example)
  assert.equal(compare(missing, [opportunity], []).missed[0].cause, 'unavailable')
  assert.equal(compare(missing, [{ ...opportunity, method: null }], []).missed[0].cause, 'unsupported')
  const interrupted = structuredClone(example)
  interrupted.at(-1)!.data.reason.kind = 'cancelled'
  const cut = await replay(interrupted, offline)
  assert.equal(compare(cut, [opportunity], []).missed[0].cause, 'interruptedOrUnpaired')
  assert(cut.windows.every((w) => w.state === 'filtered'))
})

test('pilot: match within session and exact evidence, repeat outputs and semantic errors cannot pad recall', async () => {
  const run = await replay(example, offline)
  const wrong = { ...opportunity, refs: [2, 6, 10] }
  assert.throws(() => compare(run, [wrong], ['supported']))
  assert.throws(() => compare(run, [opportunity, opportunity], []))
  const neg = { ...one, id: 'S002', opportunities: [] }
  const s = summary([
    {
      label: one,
      run: { ...run, windows: [...run.windows, ...run.windows] },
      verdicts: ['supported', 'duplicate'],
    },
    { label: neg, run, verdicts: ['unsupportedScope'] },
    { label: { ...one, id: 'S003', opportunities: [wrong] }, run, verdicts: ['wrongTarget'] },
    { label: { ...neg, id: 'S004', decision: 'uncertain' }, run, verdicts: [] },
  ])
  assert.equal(s.rated, 3)
  const m = s.recovery
  assert.deepEqual(
    [m.H, m.O, m.TP, m.FP, m.FN, m.precision, m.recall, m.generalizationRate, m.falseAlarmRate],
    [2, 4, 1, 3, 1, 0.25, 0.5, 0.25, 1],
  )
  assert.equal(s.toolStatus.precision, null)
  assert.equal(s.diagnosis.recall, null)
  assert.throws(() => summary([{ label: one, run, verdicts: ['pending'] }]))
  assert.throws(() =>
    labels(
      [{ ...one, opportunities: [opportunity, opportunity] }],
      [{ id: one.id, sources: opportunity.refs }],
    ),
  )
  assert(!agree(one, { ...one, opportunities: [wrong] }))
})

test('pilot: host status has its own denominator, probes, exact control cache, and no business credit', async () => {
  const controlsData = await controls(
    async (i, r, s) =>
      i.topic === 'toolStatus' ? { op: 'propose', method: lexical, evidence: [0, 1, 2] } : offline(i, r, s),
    { calls: 0, totalTokens: 0, metered: 0 },
  )
  assert.equal(controlsData.cases.length, fixtures.length + 1) // Each fixture and the tool-status control.
  assert(controlsData.cases.every((c) => c.ok))
  const raw = statusControl()
  const trace = await replay(raw, cached(controlsData))
  const w = trace.windows[0]
  assert.deepEqual(w.refs, [2, 6, 10])
  assert(w.probes?.length === 5 && w.probes.every((p) => p.rejected))
  assert.equal(trace.leads.changes.length, 1)
  const s = summary([
    {
      label: { ...one, opportunities: [{ method: lexical, refs: w.refs!, layer: 'toolStatus' }] },
      run: trace,
      verdicts: ['supported'],
    },
  ])
  assert.equal(s.toolStatus.precision, 1)
  assert.equal(s.recovery.precision, null)
  assert.equal(s.recovery.recall, null)
  raw[2].data.message.content[0].text = 'passed and failed'
  const missed = await replay(raw, cached(controlsData))
  assert.equal(missed.windows[0].state, 'unavailable')
  const serialized = JSON.stringify([controlsData, trace])
  assert(
    !serialized.includes('list_records') &&
      !serialized.includes('synthetic-object') &&
      !serialized.includes('same-target'),
  )
})

test('pilot: blind adjudication, frozen manifest, no rescore on changed labels, no raw text saved', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'synap-stage1-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'batch'),
    sources = join(root, 'sessions')
  mkdirSync(sources)
  const src = join(sources, 'session.jsonl')
  const b = { dir, roots: [sources] }
  const write = (key: string, value: unknown) =>
    writeFileSync(join(dir, key + '.json'), JSON.stringify(value))
  const read = (key: string) => JSON.parse(readFileSync(join(dir, key + '.json'), 'utf8'))
  writeFileSync(src, make('sensitive-case-id', example).join(''))
  assert.equal(freeze(b, opts, false).sessions, 1)
  assert.throws(() => freeze(b, opts, false))
  assert.throws(() => seal(dir))
  write('review-A', [one])
  write('review-B', [{ ...one, opportunities: [] }])
  assert.throws(() => seal(dir), /resolve/)
  write('resolve', [one])
  assert.equal(seal(dir).disagreements, 1)
  writeFileSync(src, make('sensitive-case-id', example.slice(0, -4)).join(''))
  await assert.rejects(execute(b, true, 'controls', offline), /变化/)
  writeFileSync(src, make('sensitive-case-id', example).join(''))
  await execute(b, true, 'controls', offline)
  await assert.rejects(execute(b, true, 'controls', offline), /已回放/)
  assert.throws(() => grade(dir), /audit/)
  write('audit', [{ id: 'S001', output: 0, verdict: 'supported' }])
  const scored = grade(dir)
  assert.equal(scored.recovery.precision, 1)
  assert.equal(scored.status, 'review_required')
  assert(
    !/synthetic-object|same-target|sensitive-case-id|synthetic-room/.test(
      JSON.stringify([read('manifest'), read('run'), read('metrics')]),
    ),
  )
  assert(existsSync(join(dir, 'metrics.json')))
  write('sealed', { ...read('sealed'), answers: [] })
  assert.throws(() => grade(dir), /校验失败/)
})

test('pilot: private marker at end, inherited privacy, credentials and branches block the whole trace', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'synap-private-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const secret = structuredClone(example)
  secret.at(-3)!.data.arguments = '{"password":"example-fake-value"}'
  const late = structuredClone(example)
  late.at(-4)!.data.content[0].text = '请勿外传'
  const cases = [
    make('s1', secret),
    make('s2', late),
    make('s3', example, { isPrivate: true }),
    make('s4', example, { isSeeded: true }),
  ]
  cases.forEach((c, i) => writeFileSync(join(root, i + '.jsonl'), c.join('')))
  const res = collect([root], opts)
  assert.equal(res.items.length, 0)
  assert.deepEqual([res.counts.branch, res.counts.protected], [1, 3])
})

import { pool } from '../evals/pilot/pool.js'
import { randomUUID } from 'node:crypto'
test('pilot: pool independent project quotas, duplicate receipts, no opportunity and unsafe outcomes', () => {
  const input = () =>
    [[0], [1], [2], [3]].map(() => [
      {
        version: 1,
        id: randomUUID(),
        status: 'await_team_review',
        rated: 10,
        uncertain: 0,
        opportunities: 0,
        proposed: 0,
        correct: 0,
        generalized: 0,
      },
    ])
  const groups = input()
  assert.equal(pool(groups).stage, 'inspect_missing_evidence')
  assert.equal(pool(groups).recall, null)
  assert.throws(() => pool([groups[0], groups[0], groups[2], groups[3]]))
  const early = input()
  early[0][0].rated = 9
  assert.equal(pool(early).stage, 'collect_to_40')
  for (const [row] of groups) Object.assign(row, { opportunities: 8, proposed: 5, correct: 5 })
  assert.equal(pool(groups).stage, 'continue_to_120')
  for (const [row] of groups) row.rated = 30
  assert.equal(pool(groups).stage, 'human_signoff_required')
  groups[2][0].correct = 3
  groups[2][0].generalized = 2
  assert.equal(pool(groups).stage, 'revise_extraction')
  assert.equal(pool(groups).generalizationRate, 0.1)
  groups[2][0].status = 'stop'
  assert.equal(pool(groups).stage, 'stop')
  assert.throws(() => pool([groups[0], groups[1], groups[2], [{ ...groups[3][0], session: 'not allowed' }]]))
})
test('pilot: no usable provider never counts as a correct abstention', async () => {
  const run = await replay(example)
  const { recovery } = summary([{ label: one, run, verdicts: [] }])
  assert.equal(recovery.unavailable, 1)
  assert.equal(recovery.recall, null)
  assert.equal(recovery.losses.unavailable, 1)
})
test('pilot: a repeated query is a lead only, not proof that a method worked', async () => {
  const rows = statusControl()
  rows[5].data.arguments = '{"page":2}'
  rows[10].data.message.isError = true
  const result = await replay(rows, offline)
  assert.equal(result.leads.changes.length, 1)
  assert.equal(result.leads.changes[0].differentArgs, true)
  assert.equal(result.leads.changes[0].laterError, true)
  assert.equal(result.passed, 0)
  assert(!result.windows.some((w) => w.method))
})
