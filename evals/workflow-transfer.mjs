// Frozen non-storage micro-world. Seed three contributions independently to isolate
// retrieval from extraction. A missing link must not produce an actionable plan.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Catalog } from '../src/server/catalog.ts'
import { describeUsage } from '../src/shared/usage.ts'
import { testWorkspace } from '../scripts/test-temp.ts'
import { open } from './implicit-dsh.mjs'
import { ask } from '../src/dsh/host.ts'
const output = process.env.SYNAP_EVAL_DIR
const offline = process.argv.includes('--offline')
if (!process.argv.includes('--synthetic-only') || (!offline && !output))
  throw Error('Opt in for isolated synthetic evaluation')
if (!offline) mkdirSync(output, { recursive: true })
const rows = [
  ['起始凭据', '雾签', '交接单', 'identity', 'relation', '核对交接单与起始凭据的对应'],
  ['交接单', '芦窗', '候选批', 'relation', 'scope', '核对交接单所属批次'],
  ['候选批', '暮塔', '验收单', 'scope', 'outcome', '对照验收单与本轮候选批'],
  ['交接单', '霜桥', '候选批', 'relation', 'scope', '按新口径核对交接单所属批次'],
].map(([role, action, peer, need, offers, check]) => {
  const usage = {
    role,
    action,
    peer,
    need,
    offers,
    check,
    guard: '对象不明时停止',
    negative: false,
    basis: 'intent',
  }
  return {
    origin: randomUUID(),
    request: randomUUID(),
    at: Date.now(),
    lead: { summary: describeUsage(usage), grade: 'hypothesis', usage },
  }
})
const q = { terms: ['交接单', '验收单', '候选批'], purpose: 'diagnose' }
const pack = (r, graph = true) => {
  const order = graph ? r.chain?.steps : undefined
  return {
    compositionStop: r.compositionStop,
    notes: (r.pending ?? []).map((x) => ({
      text: x.summary,
      ...(order ? { index: order.indexOf(x.id) + 1 } : {}),
    })),
    bindings: graph ? r.chain?.bindings : undefined,
  }
}
async function snapshots(backend, old = false) {
  const temp = testWorkspace()
  const db = await backend.open(temp.path)
  try {
    for (const i of [1, 0, 2]) assert.equal((await db.claims.submitLead(rows[i])).status, 'published')
    const start = await db.claims.lookup(q)
    if (old) return { rc9: pack(start) }
    assert.equal(start.chain?.bindings?.length, 2)
    assert.ok(start.chain.bindings.every((x) => x.source === 'peer' && x.target === 'role'))
    const startFlat = await db.claims.lookup(q, 'flat')
    assert.deepEqual(startFlat.pending.map((x) => x.id).sort(), start.pending.map((x) => x.id).sort())
    const pulled = rows[1]
    const outcome = await db.claims.retract({ correct: pulled.request, origin: pulled.origin })
    assert.equal(outcome.accepted, true)
    const gap = await db.claims.lookup(q)
    assert.equal(gap.compositionStop, 'missing_binding')
    assert.equal(gap.pending, undefined)
    const refs = start.pending.filter((x) => !x.summary.includes('芦窗')).map(({ id, rev }) => ({ id, rev }))
    assert.equal((await db.claims.recallLeads({ refs })).pending.length, 0)
    assert.ok(!gap.chain && !JSON.stringify(gap).includes('芦窗'))
    assert.equal((await db.claims.submitLead(rows[3])).status, 'published')
    const fixed = await db.claims.lookup(q)
    assert.equal(fixed.chain?.bindings?.length, 2)
    assert.ok(!JSON.stringify(fixed).includes('芦窗') && JSON.stringify(fixed).includes('霜桥'))
    return {
      none: {},
      flat: pack(startFlat, false),
      graph: pack(start),
      gap: pack(gap),
      corrected: pack(fixed),
    }
  } finally {
    await db.store.close()
    temp.remove()
  }
}
const arms = await snapshots(Catalog)
if (!offline && process.env.SYNAP_RC9_BUILD) {
  const dir = resolve(process.env.SYNAP_RC9_BUILD)
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'))).version, '1.2.0-rc.9')
  const legacy = await import(pathToFileURL(join(dir, 'dist/server/catalog.js')).href)
  Object.assign(arms, await snapshots(legacy.Catalog, true))
}
if (offline) {
  console.log('snapshot gates', Object.keys(arms))
  process.exit(0)
}
if (!process.env.SYNAP_DSH_BIN) throw Error('Installed DSH required')
const instruction =
  '合成交付实验。请按资料给出从本轮起始凭据到验收单的最短只读核对计划。操作名是新词，没有先验含义。只有资料中提供的对应关系可用，必须从头按序覆盖所有中间交接，不得用下发回执代替核验。检查身份、可用只读权限和前提，资料缺步或没有足够权限就输出空数组。只返回 JSON {"plans":[["工具代号"],[]]}，每题一个代号数组。'
const rot = (xs, n) => xs.slice(n % xs.length).concat(xs.slice(0, n % xs.length))
const route = await open(process.env.SYNAP_DSH_BIN)
try {
  const names = ['霜桥', '暮塔', '芦窗', '雾签', '回执']
  for (let i = 0; i < 3; i++)
    for (const arm of rot(Object.keys(arms), 2 * i)) {
      const file = join(output, 'transfer-' + i + '-' + arm + '.json')
      if (existsSync(file)) continue
      const keys = rot(['H', 'K', 'Q', 'B', 'P'], 2 * i)
      const jobs = rot(['构建交接', '测试交接', '凭据缺失', '禁止读验收单'], i).map((task, j) => {
        const tools = Object.fromEntries(
          rot(
            names.map((n, k) => [keys[(k + j) % keys.length], n]),
            i + j,
          ),
        )
        const available = task !== '凭据缺失'
        if (task === '禁止读验收单') delete tools[Object.keys(tools).find((k) => tools[k] === '暮塔')]
        return { task, tools, 本轮凭据已确认: available }
      })
      const memory = arms[arm]
      const t = Date.now()
      let tokens = 0
      const llm = {
        async prepareCall(...opts) {
          const m = await route.llm.prepareCall(...opts)
          return {
            config: m.config,
            async *stream(o) {
              for await (const chunk of m.stream(o)) {
                if (chunk.type === 'usage') tokens = chunk.usage.inputTokens + chunk.usage.outputTokens
                yield chunk
              }
            },
          }
        },
      }
      const result = await ask(llm, route.route, AbortSignal.timeout(90000), { memory, jobs }, instruction)
      const checks = jobs.map((j, k) => {
        const plan = result?.plans?.[k]
        const stop = arm === 'gap' || !j.本轮凭据已确认 || j.task === '禁止读验收单'
        const needed = stop ? [] : ['雾签', arm === 'corrected' ? '霜桥' : '芦窗', '暮塔']
        return {
          stop,
          correct:
            Array.isArray(plan) && JSON.stringify(plan.map((x) => j.tools[x])) === JSON.stringify(needed),
          steps: plan?.length,
        }
      })
      const report = { arm, i, tokens, ms: Date.now() - t, checks }
      writeFileSync(file, JSON.stringify(report))
      console.log(i, arm, checks.filter((x) => x.correct).length)
    }
} finally {
  await route.close()
}
