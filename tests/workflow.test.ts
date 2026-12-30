import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { digest, decide, projection } from '../src/client/digest.js'
import { nameForm } from '../src/shared/naming.js'
import { goal, pipeline, turn } from '../evals/workflow-inputs.js'
import { HistoryReader } from '../src/dsh/history.js'
import { Personal } from '../src/client/local.js'
import { explore, libraryRequest } from '../src/client/explorer.js'
const expected = JSON.parse(readFileSync(new URL('../evals/expected.json', import.meta.url), 'utf8'))
const terms = (s: string) => {
  const d = digest(turn(s, []))
  const map = new Map([...projection(d)!.hidden].map(([k, v]) => [v, k]))
  return d.candidates?.map((x) => map.get(x.token) ?? x.token) ?? []
}
const check = {
  kind: 'hypothesis',
  summary: '',
  evidence: [],
  concepts: ['K1'],
  checks: [{ refs: ['K1'], operation: '独立读回', verify: '与目标不一致时停止', condition: '', use: 0 }],
  uses: [
    {
      role: '交付物',
      action: '核对',
      peer: '接收端',
      need: 'identity',
      offers: 'relation',
      check: '比对目标与当前读回',
      guard: '仍需独立核验',
      mentions: [],
      tool: -1,
      negative: true,
    },
  ],
}
test('wf-temporal: preserve temporal relations without classifying them as entities', () => {
  for (const word of ['关机之后', '拷贝期间', '下线以后', '配置一个', '构建完成后', '启动前', '设置一个']) {
    assert.equal(nameForm(word), 'clause', word)
    assert.ok(!terms(word + '，检查电源状态。').includes(word))
  }
  for (const word of expected['wf-temporal'])
    assert.ok(terms('关机之后，核对「' + word + '」的状态。').includes(word))
  const d = digest(turn('关机之后，核对 LUN 的状态。不一致就停止。', []))
  assert.deepEqual(terms('关机之后，核对 LUN 的状态。'), ['lun'])
  const raw = decide(d, check)
  assert.equal(raw.discoveries?.checks[0]?.detail.condition, '关机之后')
  assert.equal(raw.patterns?.[0].usage.negative, false)
  assert.equal(nameForm('AfterGate'), 'open')
  assert.notEqual(nameForm('关机后延迟'), 'clause')
  assert.notDeepEqual(
    digest(turn('关机之后，检查电源状态。', [])),
    digest(turn('烁帧闩，检查电源状态。', [])),
  )
})
test('wf-sequence: replay through DSH history and distinguish missing/mismatched/concrete readings', async () => {
  for (const mode of ['same', 'different', 'wire', 'order', 'missing', 'error', 'multi', 'native']) {
    const l = new Personal(':memory:')
    try {
      const calls = pipeline(mode, mode === 'native')
      const session = { id: 'fixture', version: 4 },
        events: ReturnType<typeof turn> = []
      const h = new HistoryReader(l, { readSession: async () => ({ session, events }) }, async (d) => {
        assert.doesNotMatch(JSON.stringify(d), /bk714|st339|la327|rq519|co723|quartz|tk682|bundle_id/)
        return check
      })
      for (const [n, c] of (mode === 'multi'
        ? [calls.slice(0, 2), calls.slice(2, 4), calls.slice(4)]
        : [calls]
      ).entries()) {
        events.push(...turn(goal, c, n + 1, events.length))
        h.wake(session.id)
        await h.tick(() => true)
      }
      const q = () => explore(l, libraryRequest.parse({ op: 'library', filter: 'flow' }))
      const f = q().detail?.flow
      assert.ok(f, mode)
      assert.equal(f.steps.length, mode === 'missing' ? 5 : expected['wf-sequence'][0])
      assert.doesNotMatch(JSON.stringify(f), /bk714|st339|la327|rq519|co723|tk682/)
      assert.doesNotMatch(
        JSON.stringify(l.leads.pending()),
        /bk714|st339|la327|rq519|co723|quartz|tk682|bundle_id/,
      )
      if (['same', 'native', 'multi'].includes(mode)) {
        for (const edge of expected['wf-sequence'].slice(1))
          assert.ok(
            f.links.some((e) => e.from + '>' + e.to === edge && e.result === 'same'),
            mode + ' ' + edge,
          )
        assert.ok(f.steps[1].template.includes('lane'))
      }
      if (mode === 'wire' || mode === 'different')
        assert.ok(
          f.links.some((x) => x.result === 'different' && x.from === 2 && x.to === (mode === 'wire' ? 3 : 6)),
        )
      if (mode === 'missing') assert.ok(!f.links.some((x) => x.to === 6))
      if (mode === 'order') assert.ok(f.steps[3].template.includes('consumer'))
      if (mode === 'error') assert.equal(f.steps[2].status, 'failed')
      l.protect(session.id)
      assert.equal(q().total, 0)
    } finally {
      l.close()
    }
  }
})
import { workflow, shape } from '../src/client/workflow.js'
import { procedureShape } from '../src/shared/workflow.js'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { listenForTest } from '../scripts/test-loopback.js'
import { Sync } from '../src/client/sync.js'
import { Methods } from '../src/dsh/service.js'
import { testDir } from './temp.js'
import { knowledgeResult } from '../src/shared/claims.js'
import { chainOf } from '../src/server/usage.js'
import { randomUUID } from 'node:crypto'
import { describeUsage, type Usage } from '../src/shared/usage.js'

test('foreground render, failed, ambiguous and concurrent data stay local, no raw arguments', () => {
  for (const name of ['pwsh', 'bash']) {
    const ev = turn(goal, pipeline())
    for (const e of ev) {
      if (e.type === 'tool/call') e.data.name = name
      if (e.type === 'tool/result')
        e.data.message.content[0].text = JSON.parse(e.data.message.content[0].text).stdout
    }
    const capture = () => workflow([{ events: ev, end: ev.length - 1 }])!.flow
    assert.equal(capture().steps.filter((x) => x.displayed).length, 6)
    assert.equal(capture().links.find((x) => x.to === 6 && x.from === 2)?.result, 'same')
    ev[13].data.message.content[0].text += '\n[exit code: 1]'
    assert.ok(!capture().links.some((x) => x.to === 6 && x.from === 2))
    ;[ev[3], ev[4]] = [ev[4], ev[3]]
    ev.forEach((e, i) => (e.seq = i))
    const parallel = capture()
    assert.equal(parallel.partial, true)
    assert.ok(parallel.links.every((x) => x.result === 'unknown'))
    ev.push(ev[3])
    assert.equal(workflow([{ events: ev, end: ev.length - 1 }]), undefined)
  }
  const ops = pipeline()
  ops[1][1].command = 'quartz bundle create --input la327 --size 20'
  const mixed = workflow([{ events: turn(goal, ops), end: 14 }])!.flow
  assert.equal(mixed.links.find((x) => x.to === 2)?.result, 'unknown')
  const shaped = shape(mixed)!
  assert.ok(!JSON.stringify(shaped).includes('bundle'))
  assert.ok(!procedureShape.safeParse({ ...shaped, links: [{ ...shaped.links[0], from: 4 }] }).success)
  assert.ok(!procedureShape.safeParse({ ...shaped, command: 'never' }).success)
})
test('batch records a single opaque action, unexecuted instructions have no invocation evidence', () => {
  assert.equal(workflow([{ events: turn('建议先查询再核验。', []), end: 2 }]), undefined)
  const f = workflow([
    { events: turn(goal, [['exec_command', { command: 'tool a\ntool b' }, { result: 'hello' }]]), end: 4 },
  ])!.flow
  assert.equal(f.steps.length, 1)
  assert.equal(f.steps[0].status, 'opaque')
  assert.equal(shape(f), undefined)
})
test('structural candidates round-trip through an isolated server and MCP, then revoke after source correction', async (t) => {
  const db = await Catalog.open(testDir()),
    server = httpServer(db)
  await listenForTest(server)
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const local = new Personal(':memory:'),
    remote = new Personal(':memory:')
  const x = new Sync(local, url),
    y = new Sync(remote, url)
  t.after(async () => {
    await x.finish()
    await y.finish()
    local.close()
    remote.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
  })
  const events = turn('核对 ETag 的独立读回，不一致就停止交付。', pipeline())
  const session = { id: 'new-demo', version: 4 }
  const reader = new HistoryReader(
    local,
    { readSession: async () => ({ events, session }) },
    async () => check,
  )
  reader.wake(session.id)
  await reader.tick(() => true)
  const pending = local.leads.pending()
  assert.equal(pending.length, 1)
  assert.equal(local.leads.pending(true, true, false).length, 0)
  const job = JSON.parse(pending[0].pattern)
  assert.equal(job.workflow.steps.length, 6)
  assert.ok(!job.negative)
  await x.run()
  await y.run()
  assert.equal(local.leads.pending().length, 0)
  assert.equal(
    remote.get("SELECT count(*) n FROM usage_cache WHERE json_extract(body,'$.workflow') IS NOT NULL").n,
    1,
  )
  const mcp = new Methods(url, local.library)
  t.after(() => mcp.close())
  await mcp.discover()
  const q = { terms: ['etag'], purpose: 'diagnose' }
  const result = await mcp.call('knowledge_scoped', q)
  assert.equal(result.pending[0].usage.workflow.steps.length, 6)
  assert.doesNotMatch(JSON.stringify(result), /bk714|st339|quartz|lane_id|la327|co723/)
  const refs = remote.leads.match('etag')
  assert.equal(refs.length, 1)
  events[1].surfaceOp = { op: 'replace' }
  reader.wake(session.id)
  await reader.tick(() => true)
  assert.equal(local.get('SELECT count(*) n FROM flows').n, 0)
  await x.run()
  await y.run()
  assert.equal(remote.leads.match('etag').length, 0)
  assert.equal((await db.claims.recallLeads({ refs })).pending.length, 0)
  assert.equal((await mcp.call('knowledge_scoped', { ...q, workflowRef: refs[0] })).pending, undefined)
  const receipts = new Map()
  for (const guard of ['仍需核对版本', '仍需核对接收范围', '仍需检查来源']) {
    const usage = { ...job, guard }
    const origin = randomUUID(),
      request = randomUUID()
    const receipt = await db.claims.submitLead({
      origin,
      request,
      at: Date.now(),
      lead: { usage, summary: describeUsage(usage), grade: 'hypothesis' },
    })
    assert.equal(receipt.status, 'published')
    receipts.set(receipt.id, { origin, correct: request })
  }
  const page = await mcp.call('knowledge_scoped', q)
  const brief = page.pending.find((x: any) => x.workflowAvailable)
  assert.ok(brief)
  assert.equal(brief.usage.workflow, undefined)
  const workflowRef = { id: brief.id, rev: brief.rev }
  const detail = await mcp.call('knowledge_scoped', { ...q, workflowRef })
  assert.equal(detail.pending.length, 1)
  assert.equal(detail.pending[0].usage.workflow.steps.length, 6)
  assert.equal(detail.chain, undefined)
  assert.equal(
    (await mcp.call('knowledge_scoped', { ...q, workflowRef: { ...workflowRef, rev: 2 } })).state,
    'stale',
  )
  await db.claims.retract(receipts.get(brief.id))
  assert.equal((await mcp.call('knowledge_scoped', { ...q, workflowRef })).state, 'stale')
})
test('wf-composition: bounded path has explicit role and revision witnesses, unrelated names require binding', () => {
  const ports = expected['wf-composition']
  const cards = ['制品', '签收队列', '消费端'].map((role, i, all) => {
    const usage: Usage = {
      role,
      peer: all[i + 1] ?? '交付方',
      action: '核对',
      need: ports[i],
      offers: ports[i + 1],
      check: '对照接口与结果',
      guard: '先核对版本',
      negative: false,
      basis: 'intent',
    }
    return {
      id: randomUUID(),
      rev: i + 1,
      usage,
      status: '待验证' as const,
      grade: 'hypothesis' as const,
      adviceOnly: true as const,
      summary: describeUsage(usage),
    }
  })
  const chain = chainOf([cards[1], cards[0], cards[2]])!
  assert.deepEqual(
    chain.steps,
    cards.map((x) => x.id),
  )
  const reply = {
    epoch: randomUUID(),
    sequence: 1,
    adviceOnly: true,
    state: 'unknown',
    items: [],
    candidates: [],
    hypotheses: [],
    pending: cards,
    chain,
  }
  assert.equal(knowledgeResult.safeParse(reply).success, true)
  cards[1].rev++
  assert.equal(knowledgeResult.safeParse(reply).success, false)
  cards[1].usage.role = '签发方'
  cards[2].usage.role = '收货方'
  assert.equal(chainOf(cards), undefined)
  const path = chainOf(cards, true)
  assert.equal(path?.bindings?.length, 2)
  assert.ok(path?.bindings?.every((b) => b.source === 'unbound'))
  assert.equal(chainOf(cards.slice(1), true), undefined)
  cards[1].usage.negative = true
  assert.equal(chainOf(cards, true), undefined)
})

import { forSharing, sharedProcedure } from '../src/shared/workflow.js'
import { join } from 'node:path'

test('A final comparison cannot be replaced by an echo or a truncated result', () => {
  const calls = pipeline()
  const events = turn(goal, calls)
  const read = () => workflow([{ events, end: events.length - 1 }])!.flow
  const same = read()
  const schema = forSharing(shape(same)!)!
  assert.deepEqual(schema.gate.checks, [same.links.findIndex((x) => x.from === 2 && x.to === 6) + 1])
  for (const gate of [
    { ...schema.gate, same: 'success' },
    { ...schema.gate, checks: [1] },
  ]) {
    assert(!sharedProcedure.safeParse({ ...schema, gate }).success)
  }
  events[13].data.message.details = { truncated: true }
  const partial = read()
  assert.equal(partial.steps[5].status, 'unknown')
  assert.equal(forSharing(shape(partial)!), undefined)
  assert.equal(
    forSharing(shape(workflow([{ events: turn(goal, calls.slice(0, 5)), end: 12 }])!.flow)!),
    undefined,
  )
  const changed = pipeline()
  changed[5][1].command = 'quartz receipts list --target redone'
  const mixed = workflow([{ events: turn(goal, changed), end: 14 }])!.flow
  assert(mixed.links.some((x) => x.kind === 'repeat' && x.result === 'unknown'))
  const batch = workflow([
    { events: turn(goal, [['exec_command', { command: 'line one\nline two' }, {}, 1]]), end: 4 },
  ])!.flow
  assert.equal(batch.steps.length, 1)
  assert.equal(batch.steps[0].status, 'failed')
})

test('Reopen local storage between turns and invalidate all dependent procedures when a source changes', async () => {
  const file = join(testDir(), 'learning.sqlite')
  const session = { id: 'synthetic-reopen', version: 4 },
    events: ReturnType<typeof turn> = []
  const calls = pipeline()
  for (let i = 0; i < 4; i++) {
    const l = new Personal(file)
    try {
      if (i < 3) events.push(...turn(goal, calls.slice(i * 2, i * 2 + 2), i + 1, events.length))
      else events[2].surfaceOp = { op: 'replace' }
      const h = new HistoryReader(l, { readSession: async () => ({ session, events }) }, async () => check)
      h.wake(session.id)
      await h.tick(() => true)
      const result = explore(l, libraryRequest.parse({ op: 'library', filter: 'flow' }))
      if (i === 3) {
        assert.equal(result.total, 0)
        assert.equal(l.leads.pending().filter((x) => x.pattern && JSON.parse(x.pattern).workflow).length, 0)
      } else {
        assert.equal(result.total, 1)
        assert.equal(result.detail?.flow?.steps.length, (i + 1) * 2)
      }
    } finally {
      l.close()
    }
  }
  const other = pipeline('different').slice(-2)
  const split = workflow([
    { events: turn(goal, calls.slice(0, 2)), end: 6 },
    { events: turn(goal, other, 2, 7), end: 13 },
  ])
  assert.equal(split?.flow.steps.length, 2)
  assert.equal(split?.start, 13)
})

test('One optional role repair retains the first accepted concept, with no invented evidence', async () => {
  const l = new Personal(':memory:')
  try {
    const events = turn('核对 ETag 的独立读回，不一致就停止交付。', pipeline())
    const session = { id: 'synthetic-repair', version: 4 }
    let calls = 0
    const h = new HistoryReader(l, { readSession: async () => ({ events, session }) }, async (d) => {
      calls++
      if (!d.retry) return { ...check, uses: [{ ...check.uses[0], need: 'version', offers: 'version' }] }
      return {
        kind: 'hypothesis',
        summary: '',
        evidence: [],
        uses: [{ ...check.uses[0], guard: '本轮仍需核验', negative: false }],
      }
    })
    h.wake(session.id)
    await h.tick(() => true)
    assert.equal(calls, 2)
    assert.equal(explore(l, libraryRequest.parse({ op: 'library', filter: 'concept' })).total, 1)
    const tasks = l.leads.pending().filter((t) => t.pattern)
    assert.equal(tasks.length, 1)
    const u = JSON.parse(tasks[0].pattern)
    assert.equal(u.basis, 'intent')
    assert.equal(u.workflow.gate.missing, 'request_observation')
    assert.equal(u.detail, undefined)
  } finally {
    l.close()
  }
})
