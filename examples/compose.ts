import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Catalog } from '../src/server/catalog.js'
import { httpServer } from '../src/server/http.js'
import { Sync } from '../src/client/sync.js'
import { Personal } from '../src/client/local.js'
import { authorize, consent, trialState } from '../src/client/trial.js'
import { intents, type Frame } from '../src/client/frame.js'
import { methodSchema, fp, type Method } from '../src/shared/method.js'
import { planSchema, type Goal } from '../src/shared/plan.js'
import { fixtures, replay, content } from './replay.js'

const cases = JSON.parse(readFileSync(new URL('../fixtures/diagnosis.json', import.meta.url), 'utf8'))
type Ref = { id: string; revision: number }
const ref = (r: Ref) => ({ id: r.id, revision: r.revision })
async function add(db: Catalog, method: Method) {
  const requestId = randomUUID()
  const r = await db.submit({ requestId, method }, randomUUID())
  assert.equal(r.state, 'published')
  return { id: r.target!, revision: 1 }
}
async function validateLink(db: Catalog, address: string, edge: Ref, link: 'timing' | 'readback') {
  // Isolated demonstration of operator authorization and consent. Never runs in a member workspace.
  const local = new Personal(':memory:'),
    sync = new Sync(local, address)
  try {
    await assert.rejects(db.relations.decide({ ...edge, action: 'approve' }), /independent trial/)
    authorize(local, edge)
    let seq = 0
    const send = (type: string, data: any) => local.ingest('trial', { seq: seq++, type, data })
    for (const [i, arm] of [...'ABAB'].entries()) {
      const marker = trialState(local)!.marker
      assert(marker.endsWith('-' + arm))
      const probe = spawnSync(
        process.execPath,
        ['--test', '--test-reporter=tap', fileURLToPath(new URL('./probe.mjs', import.meta.url))],
        {
          encoding: 'utf8',
          timeout: 15000,
          windowsHide: true,
          env: { ...process.env, NODE_OPTIONS: '', SYNAP_EXAMPLE_ARM: arm, SYNAP_EXAMPLE_LINK: link },
        },
      )
      assert.equal(probe.status, arm === 'A' ? 1 : 0)
      const turn = i + 1
      send('user/message', { source: { kind: 'user' }, content: content(marker) })
      send('tool/call', {
        turn,
        step: 0,
        callId: 'check',
        name: 'shell',
        arguments: { command: 'node --test --test-reporter=tap' },
      })
      send('tool/result', {
        turn,
        step: 0,
        exitCode: probe.status,
        message: { toolCallId: 'check', isError: !!probe.status, content: content(probe.stdout) },
      })
      send('turn/end', { reason: { kind: 'completed' } })
    }
    assert.equal(trialState(local)?.verdict, 'supports')
    assert.equal(local.browse().stats.queued, 0)
    consent(local, edge)
    await sync.run()
    assert(sync.online)
    assert.equal((await db.relations.decide({ ...edge, action: 'approve' })).state, 'active')
  } finally {
    sync.stop()
    local.close()
  }
}
export async function compose(recovered?: Method) {
  const candidate = recovered ?? (await replay(fixtures[0])).cards[0]
  assert(candidate.recovery)
  const dir = mkdtempSync(join(tmpdir(), 'synap-example-'))
  const db = await Catalog.open(dir)
  const server = httpServer(db)
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  const url = 'http://127.0.0.1:' + (server.address() as any).port
  const client = new Client({ name: 'synap-demo', version: '1' })
  const peer = new Personal(':memory:'),
    sync = new Sync(peer, url)
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(url + '/mcp')))
    const plan = async (goal: Goal) => {
      const r = await client.callTool({ name: 'knowledge_plan', arguments: { goals: [goal] } })
      assert(!r.isError)
      return planSchema.parse(r.structuredContent)
    }
    const a = await add(db, methodSchema.parse(cases.order)),
      b = await add(db, methodSchema.parse(cases.timing)),
      c = await add(db, candidate)
    const initial: Frame = {
      goals: [
        { problem: 'order', kind: 'observed', when: 'waitFails', actions: ['single', 'group', 'wait'] },
      ],
    }
    const root = intents(initial)[0]
    assert.equal(root.when, 'waitFails')
    const baseline = await plan(root)
    assert.equal(
      baseline.paths[0].steps.some((x) => x.item.id === c.id),
      false,
    )
    const proposed = await db.relations.suggest({ from: a, to: b, kind: 'routes_to', port: 'waitFails' })
    const second = await db.relations.suggest({
      from: b,
      to: c,
      kind: 'verifies',
      port: 'timeout',
      scope: 'age',
    })
    await validateLink(db, url, { id: proposed.id, revision: proposed.rev }, 'timing')
    await validateLink(db, url, { id: second.id, revision: second.rev }, 'readback')
    const first = await plan(root)
    const path = first.paths[0]
    assert.equal(path.reason, 'awaiting-observation')
    assert.deepEqual(
      path.steps.map((x) => x.item.id),
      [a.id, b.id],
    )
    const follow = { root: ref(a), via: path.steps[1].link!, at: ref(b), when: 'timeout' as const }
    const next = await plan({ ...root, follow })
    assert.deepEqual(
      next.paths[0].steps.map((x) => x.item.id),
      [a.id, b.id, c.id],
    )
    assert.equal(next.paths[0].reason, 'conditional')
    assert.equal(next.paths[0].steps[2].conditional, true)
    assert.equal(next.adviceOnly, true)
    const before = await sync.recall('consumer', initial)
    assert.match(before, /分段计时/)
    assert(!before.includes(c.id))
    const after = await sync.recall('consumer', {
      goals: [],
      continuation: { kind: 'observed', when: 'timeout' },
    })
    assert.match(after, /若缓存随时龄变化/)
    assert.match(after, /原判据复验两次/)
    assert(Buffer.byteLength(after) <= 600)
    const veto = await plan({ ...root, follow, missing: ['observe'] })
    assert(!veto.paths[0].steps.some((s) => s.item.id === c.id))
    const stale = await plan({ ...root, follow: { ...follow, at: { ...b, revision: 2 } } })
    assert.equal(stale.paths[0].steps.length, 0)
    const wrong = await plan({ ...root, follow: { ...follow, when: 'unstable' } })
    assert.equal(wrong.paths[0].steps.at(-1)?.action, 'pause')
    const negative = await plan({ ...root, when: 'onlyGroup' })
    assert.deepEqual(
      negative.paths[0].steps.map((s) => s.action),
      ['shared'],
    )
    assert.equal((await plan({ ...root, missing: ['serial'] })).paths[0].steps.length, 0)
    assert.equal(
      (await db.related(c.id)).graph.some((r) => r.rel === 'failed_attempt'),
      true,
    )
    // The same content without usable edges may not authorize a continuation.
    const refutation = await db.relations.vote({
      id: second.id,
      revision: 2,
      installation: randomUUID(),
      protocol: 'paired-repeat-v1',
      verdict: 'refutes',
    })
    assert.equal(refutation.state, 'recorded')
    assert.equal(
      await db.planner.current({ epoch: next.epoch, cursor: next.cursor, generation: next.generation }),
      false,
    )
    const revoked = await plan({ ...root, follow })
    assert.equal(revoked.paths[0].reason, 'revoked')
    assert.equal(revoked.paths[0].steps.length, 2)
    await db.govern(b.id, 'delete', 1)
    assert.equal((await plan({ ...root, follow })).paths[0].steps.length, 0)
    await db.govern(c.id, 'delete', 1)
    await sync.run()
    assert.equal(peer.candidates('cache').length, 0)
    assert.equal(
      (await db.submit({ requestId: randomUUID(), method: candidate }, randomUUID())).state,
      'banned',
    )
    assert.equal(fp(candidate), fp(next.paths[0].steps[2].item.method))
    return {
      dataset: 'synthetic',
      noApprovedLinks: baseline.paths[0].steps.map((s) => s.item.method.problem),
      afterOrder: path.steps.map((s) => s.item.method.problem),
      afterTimeout: next.paths[0].steps.map((s) => s.item.method.problem),
      conditions: next.paths[0].reason,
      abTrials: 2,
      executions: 8,
      revoked: revoked.paths[0].reason,
      afterDeletion: 'banned',
      promptBytes: [before, after].map((s) => Buffer.byteLength(s)),
    }
  } finally {
    await client.close()
    sync.stop()
    peer.close()
    server.closeAllConnections()
    server.close()
    await db.store.close()
    rmSync(dir, { recursive: true, force: true })
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await compose(), null, 2))
