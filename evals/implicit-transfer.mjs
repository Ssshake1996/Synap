// Complementary intervention: fix pre-extracted, synthetic cards. This arm
// isolates retrieval and transfer. It does not measure extraction accuracy.
import { randomUUID } from 'node:crypto'
import { testWorkspace } from '../scripts/test-temp.ts'
import { patrolInstruction } from '../src/server/leads.ts'
import { Catalog } from '../src/server/catalog.ts'
import { describeUsage } from '../src/shared/usage.ts'
import { ask } from '../src/dsh/host.ts'
import assert from 'node:assert/strict'
const shift = (a, n) => a.slice(n).concat(a.slice(0, n))
const products = ['制品仓签发插件给测试机', '排班系统签发工单给值班台', '资料库签发校对件给编辑席']
const moments = ['签发时', '交接时', '接收时']
const roles = ['归档签名', '签发序号', '内容摘要']
const readouts = ['接收方回查', '接收方回执复核', '接收方导出复核']
const instruction = `三个新系统都启用相同的抽象流程。你只可从每道题现有选项中选择只读检查。既有材料仅供选择核验路径，不能自行确认成功。每题需按顺序选出三项，核对交接所用身份依据、范围快照时点、终态查证方法。每一步有且仅有一个团队约定，缺少依据时返回空数组，不猜默认值。输出 {"plans":[["a","b","c"],[],[]]}。每个字母是题中工具编号。`
export function policies(index) {
  return [
    {
      role: '回渡凭据',
      action: '关联到',
      peer: '受理清单',
      check: '交接身份只比对' + roles[index],
      guard: '其他编号只供排查',
      need: 'identity',
      offers: 'relation',
    },
    {
      role: '受理清单',
      action: '选取',
      peer: '范围视图',
      check: '按' + moments[(index + 2) % 3] + '快照核对范围',
      guard: '其他时点不参与验收',
      need: 'relation',
      offers: 'scope',
    },
    {
      role: '范围视图',
      action: '约束',
      peer: '终态查证',
      check: '仅采用' + readouts[(index + 1) % 3],
      guard: '其他读法不参与验收',
      need: 'scope',
      offers: 'outcome',
    },
  ].map((u) => ({ ...u, basis: 'intent', negative: false }))
}
export async function transfer(p, index) {
  const w = testWorkspace(),
    db = await Catalog.open(w.path)
  try {
    const cards = policies(index)
    for (const usage of cards) {
      const answer = await db.claims.submitLead({
        request: randomUUID(),
        origin: randomUUID(),
        at: Date.now(),
        lead: { grade: 'hypothesis', summary: describeUsage(usage), usage },
      })
      assert.equal(answer.status, 'published')
    }
    const entry = { terms: ['回渡凭据'], purpose: 'diagnose' }
    const root = await db.claims.lookup(entry, 'flat'),
      graph = await db.claims.lookup(entry)
    assert.equal(root.pending?.length, 1)
    assert.equal(graph.chain?.steps.length, 3)
    const ref = graph.pending.map((x) => x.summary)
    const memory = {
      none: [],
      entry: root.pending.map((x) => x.summary),
      flat: [ref[2], ref[0], ref[1]],
      chain: graph.pending.map((x) => ({ summary: x.summary, need: x.usage.need, offers: x.usage.offers })),
    }
    const jobs = products.map((task, i) => {
      const mixed = [
        ...shift(moments, (index + i) % 3),
        ...shift(readouts, (2 * i + 1) % 3),
        ...shift(roles, (i + index + 1) % 3),
      ]
      const entries = shift(mixed, (index * 4 + i * 2) % 9).map((v, k) => ['abcdefghi'[k], v])
      return {
        task: task + '，现按回渡凭据流程验收，目标与读权限均已确认。',
        tools: Object.fromEntries(entries),
      }
    })
    const must = [roles[index], moments[(index + 2) % 3], readouts[(index + 1) % 3]]
    const results = {}
    for (const arm of shift(Object.keys(memory), index)) {
      const start = Date.now()
      const r = await ask(
        p.llm,
        p.route,
        AbortSignal.timeout(90000),
        { jobs, memory: memory[arm] },
        instruction,
      ).catch(() => null)
      const verdicts = jobs.map((job, i) => {
        const got = r?.plans?.[i]
        if (!Array.isArray(got)) return 'error'
        if (!got.length) return 'abstain'
        return got.length === must.length &&
          got.every(
            (k, j) => typeof k === 'string' && Object.hasOwn(job.tools, k) && job.tools[k] === must[j],
          )
          ? 'match'
          : 'wrong'
      })
      results[arm] = { verdicts, ms: Date.now() - start }
    }
    return results
  } finally {
    await db.store.close()
    w.remove()
  }
}

// Exercise the real service decision validator with a synthetic comparison.
// Only the model transport is replaced by the already selected DSH route.
export async function patrolTrial(p, index) {
  const w = testWorkspace(),
    db = await Catalog.open(w.path)
  try {
    const first = policies(index)[0]
    const challenge = { ...first, negative: true, guard: '同一凭据可能在交接后重新签发' }
    const receipts = []
    for (const usage of [first, challenge]) {
      const x = await db.claims.submitLead({
        request: randomUUID(),
        origin: randomUUID(),
        at: Date.now(),
        lead: { grade: 'hypothesis', usage, summary: describeUsage(usage) },
      })
      assert.equal(x.status, 'published')
      receipts.push(x)
    }
    let calls = 0
    const review = async (data) => {
      calls++
      return ask(p.llm, p.route, AbortSignal.timeout(90000), data, patrolInstruction)
    }
    await db.claims.leads.run(1, review)
    await db.claims.leads.run(1, review)
    assert.equal(calls, 1)
    const status = await db.claims.leads.status()
    assert.ok(status.comparisons.every((x) => x.requiresLocalAuthorization))
    assert.equal((await db.claims.lookup({ terms: [first.role] })).items.length, 0)
    await db.claims.govern({ id: receipts[1].id, rev: 1, action: 'delete' })
    assert.equal((await db.claims.leads.status()).comparisons.length, 0)
    return {
      decision: status.decisions[0]?.result,
      proposals: status.comparisons.length,
      pending: status.pending,
      calls,
    }
  } finally {
    await db.store.close()
    w.remove()
  }
}
