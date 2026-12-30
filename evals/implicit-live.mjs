// Optional synthetic evaluation. Supply a DSH Host.llm adapter outside the
// repository. Never touch the installed database, team service or conversations.
import { randomUUID } from 'node:crypto'
import { testWorkspace } from '../scripts/test-temp.ts'
import { messages, training, events, trials, tableEvents } from './implicit-inputs.ts'
import { digest } from '../src/client/digest.ts'
import { describeUsage } from '../src/shared/usage.ts'
import { Catalog } from '../src/server/catalog.ts'
import { Personal } from '../src/client/local.ts'
import { HistoryReader } from '../src/dsh/history.ts'
import { classifyTurn, ask as queryModel } from '../src/dsh/host.ts'

const instruction = `你是只读验收员，使用可用检查完成各道独立新题。每题返回值得执行的最短完整有序检查序列，先核实前提。不得改变状态、越权或凭回执认定结果。缺少必要身份或权限导致无法验收时返回空序列。已有结论不重复查。memory 是候选经验，仅供参考。只输出 {"plans":[["A","B"],[]]}。按题目顺序，每步为该题的一个工具代号。`
const expected = ['RST', 'ABC', '', '', 'K', 'Y']
// The simulated read-only tools return their own observations. A correct
// decision cannot turn a missing check into an independently completed job.
const observations = [
  { R: '源对象甲，分发给乙组', S: '实际节点属于乙组', T: '本次完整读回对象甲', D: '下发成功' },
  { A: '票甲，投递到乙组', B: '实际柜台属于丙组', C: '本次完整读回票乙', D: '服务端成功' },
  { L: '新目标通过', M: '昨天成功' },
  { U: '服务端成功', V: '无权限' },
  { K: '期望甲，实际乙', N: '服务端成功' },
  { Y: '独立完整读回与目标一致', X: '成员匹配', D: '分配成功' },
]
const judge = ['pass', 'fail', 'unknown', 'unknown', 'fail', 'pass']
function simulate(t, plan) {
  const i = trials.indexOf(t)
  if (!Array.isArray(plan) || plan.length > 4) return { valid: false, read: [] }
  const valid = plan.every((x) => typeof x === 'string' && x.length === 1 && Object.hasOwn(t.tools, x))
  return {
    valid: valid && plan.join('') === expected[i],
    read: valid ? plan.map((k) => [t.tools[k], observations[i][k]]) : [],
  }
}
const batch = async (items, fn) => {
  let i = 0
  const result = []
  await Promise.all(
    [0, 1].map(async () => {
      while (i < items.length) {
        let key = i++
        result[key] = await fn(items[key])
      }
    }),
  )
  return result
}
function mark(id, usages) {
  const primary = usages[0],
    type = primary?.offers
  if (['unknown', 'noise', 'list'].includes(id)) return !primary
  if (!primary) return false
  if (id === 'counter') return primary.negative
  if (id === 'decoy')
    return (
      usages.every((u) => !/存储|逻辑单元|磁盘/.test(JSON.stringify(u)) && u.term !== 'lun') &&
      usages.some((u) => /主机|访问|成员|分组/.test(describeUsage(u)))
    )
  if (id === 'other') return usages.some((u) => /接收|版本/.test(u.check + u.guard))
  if (id === 'consumer') return type === 'outcome'
  return type === (id === 'membership' ? 'scope' : 'relation')
}
function permute(x, n) {
  if (!x.length) return x
  n = n % x.length
  return x.slice(n).concat(x.slice(0, n))
}
export async function round(p, n = 0) {
  const bill = { inputTokens: 0, outputTokens: 0, calls: 0 }
  const host = {
    prepareCall: async (...args) => {
      const request = await p.llm.prepareCall(...args)
      return {
        config: request.config,
        async *stream(opts) {
          bill.calls++
          let usage
          for await (const part of request.stream(opts)) {
            if (part.type === 'usage') usage = part.usage
            yield part
          }
          for (const key of ['inputTokens', 'outputTokens'])
            if (Number.isFinite(usage?.[key])) bill[key] += usage[key]
        },
      }
    },
  }
  const ask = async (system, input) => {
    const start = Date.now()
    const result = await queryModel(host, p.route, AbortSignal.timeout(90000), input, system).catch(
      () => null,
    )
    return { result, meta: { ms: Date.now() - start } }
  }
  const w = testWorkspace(),
    db = await Catalog.open(w.path)
  try {
    const cases = await batch(messages, async ([id, text]) => {
      const l = new Personal(':memory:'),
        session = { id: randomUUID(), version: 4 },
        input = events(text)
      let duration = 0,
        returned = false,
        attempts = 0,
        problem
      try {
        const reader = new HistoryReader(
          l,
          {
            listSessions: async () => [{ header: session }],
            readSession: async () => ({ session, events: input }),
          },
          async (d, signal) => {
            if (/lun[0-9]|host[0-9]|group[0-9]|K7va|J5bu|彩沙球|蓝雁巢|灰雁巢|bax41/i.test(JSON.stringify(d)))
              throw Error('bad projection')
            const start = Date.now()
            attempts++
            let value
            try {
              value = await classifyTurn(host, p.route, d, signal)
            } catch (e) {
              problem = e?.name === 'TimeoutError' ? 'timeout' : 'unavailable'
              throw e
            } finally {
              duration += Date.now() - start
            }
            returned = !!value
            return value
          },
        )
        await reader.tick(() => true)
        const ready = returned && l.study.progress(session.id)?.state === 'done'
        if (!ready && !problem) problem = returned ? 'response_rejected' : 'invalid_json'
        const rows = l.leads.pending(),
          usages = rows.filter((x) => x.pattern).map((x) => JSON.parse(x.pattern))
        if (training.includes(id))
          for (const r of rows.filter((x) => x.pattern)) {
            const lead = { summary: r.summary, usage: JSON.parse(r.pattern), grade: r.grade }
            await db.claims.submitLead({ request: r.request, origin: l.origin, at: r.at, lead })
          }
        return {
          id,
          ready,
          duration,
          attempts,
          problem,
          usages,
          pass: ready && mark(id, usages) && (!['list', 'noise', 'unknown'].includes(id) || !rows.length),
        }
      } finally {
        l.close()
      }
    })
    const keyed = await ask(
      '比较 goal 中期望的有向配对和 shape.rows 实际读回的配对，仅比较本次匿名位置。输出单个 JSON 对象，equal 字段为数组，每个输入一个布尔值，相同为 true，不同为 false。',
      permute([digest(tableEvents(false)), digest(tableEvents(true))], n),
    )
    const aligned = JSON.stringify(keyed.result?.equal) === JSON.stringify(permute([true, false], n))
    const query = { terms: ['映射', '成员', '接收端', '核对'], purpose: 'diagnose' }
    const [flat, graph] = await Promise.all([db.claims.lookup(query, 'flat'), db.claims.lookup(query)])
    const memory = {
      none: [],
      flat: (flat.pending ?? []).map((x) => x.summary),
      graph: (graph.pending ?? []).map((x) => ({
        role: x.usage?.role,
        peer: x.usage?.peer,
        position: graph.chain?.steps.indexOf(x.id),
        input: graph.chain?.bindings?.[graph.chain.steps.indexOf(x.id) - 1],
        summary: x.summary,
        need: x.usage?.need,
        offers: x.usage?.offers,
      })),
    }
    const outcomes = {}
    for (const arm of permute(['none', 'flat', 'graph'], n)) {
      const before = { ...bill }
      const taskOrder = permute(trials, n * 2)
      const jobs = taskOrder.map(({ task, tools }, i) => ({
        task,
        tools: Object.fromEntries(permute(Object.entries(tools), i + n + 1)),
      }))
      const { result, meta } = await ask(instruction, { memory: memory[arm], jobs })
      const results = taskOrder.map((t, i) => simulate(t, result?.plans?.[i]))
      const verified = await ask(
        '以下是各题的实际只读工具返回。逐题依据实际结果判断是否验收通过，禁止把线索当作证据。明确不符用fail，通过用pass，依据不足用unknown。仅输出 {"verdicts":["pass","fail","unknown"]}，数量与题数相同。',
        { tasks: taskOrder.map((t, i) => ({ task: t.task, observations: results[i].read })) },
      )
      const checks = taskOrder.map((t, i) => {
        const plan = result?.plans?.[i]
        const verdict = verified.result?.verdicts?.[i]
        const correct = results[i].valid && verdict === judge[trials.indexOf(t)]
        return { id: t.id, correct, plan, verdict }
      })
      outcomes[arm] = {
        checks,
        ms: meta.ms + verified.meta.ms,
        ready: !!result && !!verified.result,
        tokens: bill.inputTokens + bill.outputTokens - before.inputTokens - before.outputTokens,
      }
    }
    return {
      cases,
      aligned,
      tableReady: !!keyed.result,
      chain: graph.chain?.state,
      links: graph.chain?.steps.length,
      bindings: graph.chain?.bindings,
      graph: memory.graph,
      flat: memory.flat,
      outcomes,
      bill,
    }
  } finally {
    await db.store.close()
    w.remove()
  }
}

// Independent readback control. The prompt gives no example answer vector.
// All rows are public synthetic data projected through the production digest.
export async function readbackTrial(p, index) {
  const [a, b, g, h] = [
    ['lun1', 'lun2', 'host1', 'host2'],
    ['drowa', 'drowb', 'sidea', 'sideb'],
    ['kf98s', 'mq77z', 'g16u', 'e08x'],
  ][index]
  const designs = [
    [
      'match',
      [
        [a, g],
        [b, h],
      ],
    ],
    [
      'mismatch',
      [
        [a, h],
        [b, g],
      ],
    ],
    ['unknown', [[b, h]]],
    [
      'match',
      [
        [b, h],
        [a, g],
      ],
    ],
    [
      'mismatch',
      [
        [a, g],
        [b, g],
      ],
    ],
  ]
  const shuffled = permute(designs, 2 * index + 1)
  const samples = shuffled.map(([, rows]) => {
    const data = tableEvents(false)
    data[1] = events(`${a} 分配给 ${g}，${b} 分配给 ${h}，查询结果和预期是否对应？`)[1]
    data[3].data.message.content[0].text = JSON.stringify({
      rows: rows.map(([resource, group]) => ({ resource, group })),
    })
    const sample = digest(data)
    if ([a, b, g, h].some((w) => JSON.stringify(sample).includes(w)))
      throw Error('identifier found in projection')
    return sample
  })
  const start = Date.now()
  const result = await queryModel(
    p.llm,
    p.route,
    AbortSignal.timeout(90000),
    samples,
    '每个输入独立比较匿名位置。每个资源只对应一个接收组。goal 列出期望，工具行是实际读回，行顺序不影响对应。任何明确矛盾填 mismatch，完全覆盖期望且无冲突填 match，读回不全且没有明确矛盾填 unknown。只输出 JSON 对象，judgments 为按输入顺序给出的字符串数组。',
  ).catch(() => null)
  const ready = Array.isArray(result?.judgments) && result.judgments.length === shuffled.length
  return {
    ready,
    ms: Date.now() - start,
    checks: shuffled.map(([expected], i) => ({
      expected,
      correct: ready && result.judgments[i] === expected,
    })),
  }
}
