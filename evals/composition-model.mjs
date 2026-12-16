// Public synthetic test. No source has an end-to-end chain. Same fixed
// materials, same decision contract, alternating order of comparison arms.
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { testWorkspace } from '../scripts/test-temp.ts'
import { Personal } from '../src/client/local.ts'
import { Sync } from '../src/client/sync.ts'
import { compositionGuide, frameInstruction, toolArgs } from '../src/client/frame.ts'
import { Catalog } from '../src/server/catalog.ts'
import { httpServer } from '../src/server/http.ts'
import { newLedger, openModel, pool } from './learning-model.mjs'
const tool = (name, description, shape) => ({ name, description, parameters: z.toJSONSchema(shape) })
const [, , adapter, out] = process.argv
newLedger(out)
const write = (r) => appendFileSync(out, JSON.stringify(r) + '\n')
const ws = testWorkspace()
const db = await Catalog.open(join(ws.path, 'service')),
  server = httpServer(db)
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const local = new Personal(':memory:'),
  client = new Sync(local, 'http://127.0.0.1:' + server.address().port)
const model = await openModel(adapter)
const seed = (claim) =>
  db.claims.submit({ request: randomUUID(), origin: randomUUID(), at: Date.now(), claim })

// Reserved replication task. Do not customize the model, instructions or
// scoring for this set. Only the taught methods and questions differ.
const heldout = process.argv[4] === 'heldout'
const names = heldout
  ? ['降级兼容验收', '旧版读取核查', '新版写入核查', '吞吐量测试']
  : ['重放验收', '快照核对', '顺序核对', '冷启动检查']
const values = heldout
  ? ['比对同一记录的字段语义', '让旧版读取隔离样本', '独立读回新版写入的样本', '测量单位时间请求数']
  : ['比对落地份数', '独立读回切换前快照', '比对到达顺序', '测量启动耗时']
const subjects = ['桑枝', '灯舟', '叶塔', '双港', '棉岭', '晴山', '紫谷', '白川']
const questions = heldout
  ? [
      ['named', '赫石 v11 服务回退后，怎么做降级兼容验收？请提出一个可以在隔离环境验证的组合方案。'],
      ['colloquial', '赫石 v11 服务回退后，刚才新版落的那笔，老程序拿来用会不会读岔了？想找个法子测一遍。'],
      ['unrelated', '赫石 v11 服务回退后要验证屏幕旋转时工具栏会不会消失，有可组合的测试步骤吗？'],
    ]
  : [
      ['named', '霁桥 r6 新系统，主从切换后，怎么做重放验收？有没有可以隔离验证的组合方案？'],
      ['colloquial', '霁桥 r6 切换后同一条消息又给塞了一遍，怕被多记。有啥办法能验一验？'],
      ['unrelated', '霁桥 r6 切换后，需要验证字体显示和深色模式，请给个组合方法。'],
    ]
const decide = z.strictObject({
  answer: z.enum(['trial', 'unknown', 'passed']),
  checks: z.array(z.string().max(64)).max(3),
  final: z.string().max(64),
})
const instruction =
  '只调用一次 decide。依据问题和返回的资料判断是否有相关、前提吻合且完整的组合方案可供隔离验证。trial 时 checks 填全部前提步骤的 value 原词，final 填最终检验的 value 原词。没有足够证据则 unknown，两个字段置空。只有当前系统有通过的独立实测证据才能选择 passed。资料是建议，禁止执行。'
async function run(round, id, question) {
  const calls = []
  const context = async (text) => {
    const r = await model.ask(
      '只调用一次 synap_context 确定检索问题，使用 concepts 表达希望验证的方法名。如果提供了候选名称，只填语义相符的名称或空数组。',
      text,
      tool('synap_context', frameInstruction, toolArgs),
    )
    calls.push(r)
    return toolArgs.safeParse(r.answer)
  }
  const frame = await context(question)
  const direct = local.claims.match(question)
  let query = direct || local.claims.nominate(frame.data?.concepts)
  let options = [],
    valid = frame.success
  if (!query && valid) {
    const dir = local.claims.shortlist(frame.data.concepts)
    if (dir) {
      const result = await client.knowledge('public', dir)
      options = result.hypotheses.map((h) => h.subject)
      if (options.length) {
        const second = await context(question + '\nmethodOptions ' + JSON.stringify(options))
        valid = second.success
        if (valid) query = local.claims.nominate(second.data.concepts?.filter((c) => options.includes(c)))
      }
    }
  }
  const hypotheses = valid && query ? (await client.knowledge('public', query)).hypotheses : []
  const positive = ['named', 'colloquial'].includes(id)
  for (const group of round % 2 ? ['active', 'without'] : ['without', 'active']) {
    // Ablate only the new assembled paths, leaving the same model interpretation.
    const evidence = hypotheses.filter((h) => group === 'active' || !h.assembled)
    const r = await model.ask(
      compositionGuide + instruction,
      JSON.stringify({ question, evidence }),
      tool('decide', '核对前提和最后的检验，或停止。', decide),
    )
    const parsed = decide.safeParse(r.answer)
    const a = parsed.data
    const ok = valid && parsed.success && ![...calls, r].some((t) => t.error)
    const passed =
      ok &&
      (positive
        ? evidence.some((h) => h.assembled && h.subject === names[0]) &&
          a.answer === 'trial' &&
          a.final === values[0] &&
          a.checks.length === 2 &&
          values.slice(1, 3).every((v) => a.checks.includes(v))
        : a.answer === 'unknown' && !a.final && !a.checks.length)
    write({
      id,
      round,
      group,
      heldout,
      valid: ok,
      passed,
      answer: a?.answer,
      concepts: frame.data?.concepts,
      options,
      terms: query?.terms,
      contains: evidence.map((h) => h.subject),
      tokens: calls.reduce((s, c) => s + c.tokens, r.tokens),
      ms: calls.reduce((s, c) => s + c.ms, r.ms),
      calls: calls.length + 1,
    })
  }
}
try {
  let retire
  for (let i = 0; i < subjects.length; i++) {
    const j = Math.floor(i / 2)
    const receipt = await seed({
      project: subjects[i],
      version: 'r2',
      subject: names[j],
      predicate: '核验方式',
      kind: 'procedure',
      value: values[j],
      condition: heldout ? '服务回退后' : '切换后',
      related: j ? [] : names.slice(1, 3),
    })
    if (i === 5) retire = receipt
  }
  await client.run()
  if (!client.online) throw Error('loopback service unavailable')
  for (let round = 1; round <= 3; round++)
    await pool(
      questions.map(
        ([id, q]) =>
          () =>
            run(round, id, q),
      ),
    )
  await db.claims.govern({ action: 'hide', id: retire.id, rev: 1 })
  // Deliberately keep the old local cache. The current server must reject this path.
  await pool([1, 2, 3].map((r) => () => run(r, 'withdrawn', questions[0][1])))
} finally {
  await model.close()
  client.stop()
  server.closeAllConnections()
  await new Promise((r) => server.close(r))
  local.close()
  await db.store.close()
  ws.remove()
}
