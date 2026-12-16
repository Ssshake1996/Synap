import { comparisonAnswer } from './comparison.js'
import type { Pattern } from '../shared/learning.js'
import { foldChinese } from '../shared/language.js'
import { checkDiagnosis } from './diagnosis.js'
import { verifyRecovery } from './recovery.js'
import type { Binding, Trace } from './tools.js'
import { comparable, contrasts, project } from './window.js'
import { layer, type Evidence } from './results.js'
import { dictionary, methodSchema, type Method, type Problem } from '../shared/method.js'
import { z } from 'zod'
export interface Event {
  seq: number
  /** DSH event time in Unix milliseconds. Older replay fixtures only have sequence numbers. */
  time?: number
  type: string
  data: any
  surfaceOp?: { op: string }
}
export type Observation = {
  comparison?: Pattern & { arm: 'A' | 'B' }
  role: 'goal' | 'tool' | 'summary'
  action: string[]
  result: string[]
  topic: Problem[]
  source: number
  outcome?: Evidence
  trace?: Trace
  binding?: Binding
}
export type Route = { provider: string; model: string }
export type Input = {
  mode?: 'recovery' | 'diagnosis' | 'comparison'
  topic: Problem
  previous: Method | null
  evidence: Omit<Observation, 'source' | 'binding'>[]
  newFrom: number
}
export type Extract = (input: Input, route: Route, signal: AbortSignal) => Promise<unknown>
export const extraction = z.strictObject({
  op: z.enum(['none', 'propose', 'revise', 'withdraw', 'support']),
  evidence: z.array(z.int().nonnegative()).max(24),
  method: methodSchema.nullable(),
})
export type Extraction = z.infer<typeof extraction>
export const instruction =
  `从已有软件问题的去标识轨迹提炼可迁移的诊断、验证或选择方法。每次只分析一个问题，不得把操作成功当最优或把相关性写成原因。evidence 为按时间记录的结构化信号。source 只在本地，引用从 0 开始的数组下标。newFrom 是本轮第一条证据的下标。trace.family 和 subject 是窗口内的临时编号，分别表示工具类别和相同目标与验收判据。host 是宿主报错标志，process 是进程退出状态，words 仅为正文用词。三者都不能代替目标验证。只允许同一判据、同一目标下确实执行的对照。readback 仅限状态核验，有 observe 前提且 steps 包含 checkValue，verify 用 readback，分支仅允许 match、mismatch 或 unstable，去向仅为 checkValue、consistency、pause、limit 或 rerun。工具观察优先，忽略复述，unknown、skipped 不算验证。考虑同时改变的变量、反例和停止条件。只有同目标、同判据的独立工具对照才提出方法。中文口述、推测、提问、引文、复述和否定句都不能代替工具验收。“没有超时”只能排除本次超时，“不一定失败”表示结论未定。失败尝试只限定适用边界。优先保留最少的必要步骤，禁止凭空增加未验证的操作。有反证应 revise 或 withdraw。若证据不足、仅环境事实、单次成功或词表无法正确表达，返回 {"op":"none","evidence":[],"method":null}。
只返回合法 JSON，保留词典英文键，禁止翻译字段或输出原文。op 只能为 none/propose/revise/withdraw/support。引用新证据必须包含有效下标。propose 和 revise 返回 {"op":"propose","evidence":[0,1],"method":{"problem":"一个 problems 键","preconditions":["conditions 键"],"steps":["actions 键","另一个 actions 键"],"branches":[{"when":"observations 键","then":"actions 键"}],"verify":"verifications 键","stop":"stops 键"}}。其他 op 的 method 必须为 null。group、reverse 须序列前提 serial；wait 需要 clock。只能用对应词典键，禁止实例值。` +
  JSON.stringify(dictionary)

export const statusInstruction =
  '复核同一类工具调用的宿主标志和正文用词是否可以相互替代。只判读信号，不推断业务结果、根因或修复。每行是已配对的独立调用。host 为 ok 表示没标错，error 表示标错。words 为 negative 或 mixed 算有失败词，none 或 positive 算无失败词。仅在同一 trace.family 内判断。若同时观测到 ok 有失败词、error 有失败词、ok 无失败词，选 textConflict。若同时观测到 error 无失败词、ok 无失败词、error 有失败词，选 silentError。只选实际具备三项对照的分支，可多选。仅输出 JSON 对象，ports 是选中的分支键数组，evidence 是支持这些对照的 evidence 数组下标，从 0 开始。若无充分证据输出 {"ports":[],"evidence":[]}。禁止其他字段。'
export function statusAnswer(input: Input, raw: unknown) {
  const a = z
    .strictObject({
      ports: z.array(z.enum(['textConflict', 'silentError'])).max(2),
      evidence: z.array(z.int().nonnegative()).max(24),
    })
    .parse(raw)
  if (!a.ports.length) return { op: 'none', evidence: a.evidence, method: null }
  return {
    op: input.previous ? 'revise' : 'propose',
    evidence: a.evidence,
    method: {
      problem: 'toolStatus',
      preconditions: ['paired'],
      steps: ['pairCall', 'readHost', 'readBody', 'compareSignals'],
      branches: a.ports.map((when) => ({ when, then: 'pause' })),
      verify: 'reconcile',
      stop: 'unknown',
    },
  }
}
export const privateText = (s: string) =>
  /仅本地|只在本地|仅限个人|私人|私密|不(?:要|能|可|许)?(?:向团队)?(?:上传|上行|分享|共享|外传|公开|同步)|保密|local[ -]?only|private\b|do not share/i.test(
    foldChinese(s),
  )
export const secret = (s: string) =>
  /(password|passwd|secret|token|api[ _-]?key|authorization|bearer|密钥|口令|密码|凭证|私钥|私密|:\/\/[^/\s]+@|\bsk-[\w-]{8,})/i.test(
    foldChinese(s),
  )
export function messageText(m: any): string {
  return Array.isArray(m?.content)
    ? m.content
        .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
        .map((b: any) => b.text)
        .join('\n')
        .slice(0, m.role === 'user' || m.source?.kind === 'user' ? undefined : 32000)
    : ''
}
export function observation(
  text: string,
  role: Observation['role'],
  source: number,
  op?: string[],
  error?: string,
  exit?: unknown,
): Observation {
  const outcome = role === 'tool' ? layer(text, error, exit) : undefined
  if (outcome) {
    const action = Array.from(
      new Set([
        ...(op ?? []),
        ...(outcome.family === 'typecheck'
          ? ['parseDiagnostic']
          : ['assert', 'inspectSuite', ...(outcome.targets ? ['locateCase'] : [])]),
      ]),
    )
    const result = {
      passed: 'positive',
      failed: 'negative',
      unknown: 'unknown',
      partial: 'unknown',
      skipped: 'skipped',
    }[outcome.state]
    return {
      role,
      source,
      action,
      topic: [outcome.family === 'tests' ? 'tests' : 'build'],
      result: [result],
      outcome,
    }
  }
  return { role, source, action: op ?? [], topic: [], result: [role === 'tool' ? 'unknown' : 'unconfirmed'] }
}
const realPair = (rows: readonly { role: string; result: string[] }[]) =>
  ['positive', 'negative'].every((result) => rows.some((r) => r.role === 'tool' && r.result.includes(result)))
export function eligible(events: Observation[], delta: number, previous: Method | null) {
  const fresh = events.slice(delta)
  if (!fresh.length) return false
  const has = (o: Observation, k: string) => o.result.includes(k)
  if (previous && fresh.some((s) => s.role !== 'summary' && has(s, 'correction'))) return true
  const projected = project(events)
  if (events.some((o) => o.topic.includes('toolStatus') && o.result.includes('paired')))
    return contrasts(projected).size > 0
  if (!realPair(events) || !comparable(projected)) return false
  const real = events.filter((o) => o.role === 'tool')
  const valid = (e: Observation) => has(e, 'positive') || has(e, 'negative')
  if (!fresh.some((e) => real.includes(e) && valid(e))) return false
  const pos = real.some((s) => has(s, 'positive')),
    neg = real.some((s) => has(s, 'negative'))
  const comparison =
    real.some((s) => has(s, 'compared')) ||
    new Set(real.filter(valid).map((s) => s.action.join(','))).size >= 2
  const score =
    (pos && neg ? 2 : 0) +
    (comparison ? 1 : 0) +
    (real.some((x) => x.action.includes('rerun')) ? 1 : 0) +
    (previous && fresh.some((o) => has(o, 'negative')) ? 3 : 0)
  return score >= 3
}
export function validated(input: Input, raw: unknown) {
  const reply = typeof raw === 'string' ? JSON.parse(raw) : raw
  const out = extraction.parse(input.mode === 'comparison' ? comparisonAnswer(input, reply) : reply)
  if (input.mode === 'comparison') return out
  if (out.method?.pattern) throw Error('unwitnessed comparison')
  if (out.op === 'none') {
    if (out.method || out.evidence.length) throw Error('unexpected method')
    return out
  }
  if (new Set(out.evidence).size !== out.evidence.length) throw Error('duplicate reference')
  const obs = out.evidence.map((n) => input.evidence[n])
  if (
    obs.some((o) => !o || o.result.some((k) => ['unknown', 'skipped'].includes(k))) ||
    !out.evidence.some((i) => i >= input.newFrom && input.evidence[i].role !== 'summary')
  )
    throw Error('missing evidence')
  if (input.mode === 'diagnosis') {
    checkDiagnosis(input, out)
    return out
  }
  if (input.mode === 'recovery') {
    if (!out.method || out.op !== (input.previous ? 'revise' : 'propose')) throw Error('missing recovery')
    verifyRecovery(input, out.method, out.evidence)
    return out
  }
  if (out.method?.recovery) throw Error('missing recovery evidence')
  const facts = obs.filter((o) => o.role === 'tool')
  if (
    out.op === 'withdraw' &&
    (!input.previous ||
      !out.evidence.some(
        (i) =>
          i >= input.newFrom &&
          input.evidence[i].role !== 'summary' &&
          input.evidence[i].result.some((k) => ['negative', 'correction'].includes(k)),
      ))
  )
    throw Error('no counterexample')
  if (input.topic === 'toolStatus' && out.op !== 'withdraw') {
    const ports = contrasts(obs)
    if (
      !out.method ||
      out.method.problem !== 'toolStatus' ||
      !['propose', 'revise'].includes(out.op) ||
      (out.op === 'revise') !== !!input.previous ||
      obs.some((o) => o.role !== 'tool' || !o.result.includes('paired')) ||
      out.method.branches.some((b) => !ports.has(b.when as 'textConflict' | 'silentError')) ||
      out.method.steps.some((k) => !obs.every((o) => o.action.includes(k)))
    )
      throw Error('unsupported tool contrast')
    return out
  }
  if (['propose', 'revise'].includes(out.op)) {
    if (!realPair(facts) || !comparable(facts)) throw Error('incomparable targets')
    if (out.method?.problem === 'order') {
      const performed = (action: string, result: string) =>
        facts.some((f) => f.role === 'tool' && f.action.includes(action) && f.result.includes(result))
      if (
        !['order', 'unknown'].includes(out.method.stop) ||
        out.method.verify !== 'reproduce' ||
        !out.method.preconditions.includes('serial')
      )
        throw Error('unsupported order verification')
      for (const b of out.method.branches) {
        const allowed =
          (b.when === 'onlyGroup' &&
            b.then === 'shared' &&
            performed('single', 'positive') &&
            performed('group', 'negative')) ||
          (b.when === 'waitFails' &&
            b.then === 'timing' &&
            performed('wait', 'negative') &&
            performed('single', 'positive') &&
            out.method.preconditions.includes('clock') &&
            out.method.steps.includes('wait')) ||
          (b.when === 'singleFails' && b.then === 'independent' && performed('single', 'negative'))
        if (!allowed) throw Error('unobserved branch')
      }
    }
    if (
      out.method &&
      !['order', 'toolStatus'].includes(out.method.problem) &&
      !facts.some((f) => f.trace?.operation === 'readback')
    ) {
      const has = (flag: string) => facts.some((f) => f.role === 'tool' && f.result.includes(flag))
      const suite = facts.filter((f) => f.role === 'tool' && f.outcome?.family === 'tests')
      if (
        !out.method.branches.every((b) => {
          if (
            [
              'match',
              'mismatch',
              'waitFails',
              'onlyGroup',
              'singleFails',
              'stale',
              'timeout',
              'after',
              'cost',
              'parallelOnly',
              'growing',
            ].includes(b.when)
          )
            return false
          if (b.when === 'targetFailed')
            return (
              suite.some((f) => f.outcome?.targets && f.result.includes('negative')) &&
              ['pause', 'locateCase', 'inspectSuite'].includes(b.then)
            )
          if (b.when === 'nested') return suite.length > 0 && ['inspectSuite', 'pause'].includes(b.then)
          if (b.when === 'diagnostic')
            return (
              facts.some((f) => f.outcome?.family === 'typecheck') &&
              ['parseDiagnostic', 'pause'].includes(b.then)
            )
          if (!['pause', 'limit', 'rerun', 'assert'].includes(b.then)) return false
          return (
            (b.when === 'failed' && has('negative')) ||
            (b.when === 'passed' && has('positive')) ||
            (['unstable', 'different'].includes(b.when) && realPair(facts))
          )
        })
      )
        throw Error('unsupported observation')
    }
    if (
      facts.some((x) => x.trace?.operation === 'readback') &&
      (out.method?.verify !== 'readback' ||
        !out.method.steps.includes('checkValue') ||
        !out.method.preconditions.includes('observe') ||
        out.method.branches.some(
          (b) =>
            !['match', 'mismatch', 'unstable'].includes(b.when) ||
            !['checkValue', 'consistency', 'pause', 'limit', 'rerun'].includes(b.then),
        ))
    )
      throw Error('unsupported readback')
    if (
      new Set(facts).size < 2 ||
      !out.method ||
      out.method.problem !== input.topic ||
      !facts.some((s) => s.result.includes('positive')) ||
      !facts.some((s) => s.result.includes('negative'))
    )
      throw Error('unsupported')
    if (
      !facts.some((e) => e.result.includes('compared')) &&
      new Set(facts.map((e) => e.action.join(','))).size < 2
    )
      throw Error('no comparison')
    if (
      !out.evidence.some(
        (i) =>
          i >= input.newFrom &&
          facts.includes(input.evidence[i]) &&
          input.evidence[i].result.some((k) => k === 'positive' || k === 'negative'),
      )
    )
      throw Error('no new observation')
    const seen = new Set([...facts.flatMap((o) => o.action), ...(input.previous?.steps ?? [])])
    if (out.method.steps.some((k) => !seen.has(k))) throw Error('unobserved steps')
  } else if (out.method) throw Error('unexpected method')
  return out
}
