import { foldChinese, language, resultWords, speculative } from '../shared/language.js'
import { checkDiagnosis } from './diagnosis.js'
import { verifyRecovery } from './recovery.js'
import type { Binding, Trace } from './tools.js'
import { comparable, contrasts, project } from './window.js'
import { layer, type Evidence } from './results.js'
import { classify, dictionary, methodSchema, type Method, type Problem } from '../shared/method.js'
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
  mode?: 'recovery' | 'diagnosis'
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
const actionRules: Record<string, RegExp> = {
  reloadConfig: /重载配置|重新加载配置|配置热更新/,
  invalidateEntry: /清(?:空|除|理)?(?:目标)?缓存|缓存失效|失效缓存/,
  renewBinding: /重新绑定|重新关联设备/,
  checkValue: /回读|读回|读取实际值/,
  recheck: /复验两次|两次复验|连续两次/,
  inspectSuite: /套件|npm test|node --test|汇总|# tests|ℹ tests|0 passed/i,
  locateCase: /失败目标|具体用例|用例标识|test-name-pattern/i,
  parseDiagnostic: /诊断|TS\d{4,5}|tsc|语法检查/i,
  single: /单跑|单独运行|单独执行|独立运行|single|--filter|--test-name-pattern|isolat/i,
  group: /组合|整组|一起跑|前序|suite|combined|group/i,
  reverse: /换序|交换顺序|倒序|reverse/i,
  wait: /等时|等待|sleep|wait/i,
  parallel: /并行|并发|parallel|workers/i,
  serial: /串行|serial|runInBand/i,
  assert: /test|测试|校验|assert|verify|check|复测|验证/i,
  reset: /重启|重置|reset|restart/i,
  baseline: /基线|baseline/i,
  fixinput: /seed|固定输入|种子/i,
  inspect: /读取|查看|查询|配置|config|show|get-|inspect|read/i,
  logs: /日志|log\b|trace/i,
  lookup: /环境变量|环境配置|effective|override/i,
  dependency: /依赖|依存|lockfile|npm ls/i,
  cache: /缓存|cache/i,
  refresh: /刷新|重选|refresh/i,
  binding: /绑定|探头|编号|binding/i,
  owner: /pid|占用|listen|owner/i,
  change: /修改|更改|修复|edit|write|replace|patch|diff/i,
  rerun: /复测|重跑|再次测试|rerun|retest/i,
  compare: /比较|对比|对照|比对|compare|diff/i,
  consistency: /核对|回读|读回|校对|readback/i,
  stages: /耗时|计时|时延|分段测量|timing|benchmark/i,
  request: /请求|request|curl|响应/i,
  rollback: /rollback|回滚|还原/i,
  clean: /build|编译|构建|clean/i,
  sample: /重复|多次|反复|repeat/i,
  input: /输入|参数|input|参数范围/i,
  syntax: /parse|格式|解码|decode/i,
  duplicate: /幂等|重放|重复写/i,
  resources: /占用|资源|memory|内存/i,
  checkrisk: /成本|风险|代价|可逆/i,
  minimal: /最小复现|minimal/i,
}
const hits = (s: string, rules: Record<string, RegExp>) => Object.keys(rules).filter((k) => rules[k].test(s))
export function actionsFor(s: string) {
  return hits(language(s), actionRules)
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
  if (
    outcome &&
    !(
      outcome.state === 'unknown' &&
      /^# pass [1-9]\d*\r?\n# fail 0\s*$/.test(text) &&
      !error &&
      exit === undefined
    )
  ) {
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
  text = language(text)
  // Never treat a hypothetical, a quotation or a different case as a fresh trial.
  if (role === 'goal' && (speculative.test(text) || /另一个(?:项目|对象|用例)|另外一个项目|[?？]/.test(text)))
    return { role, source, topic: classify(text), action: [], result: ['unconfirmed'] }
  const normalized = text.replace(
    /\b0 (?:tests? )?(?:failed|failures?|errors?)\b|\b(?:fail(?:ed|ures?)?|errors?)\s*[:=]?\s*0\b|(?:失败|异常)\s*[:：]?\s*0\b|\b0\s*(?:个)?(?:失败|异常)/gi,
    ' ',
  )
  const { clean, negative, positive } = resultWords(normalized)
  const result = hits(clean, {
    skipped:
      /no tests|\b0 tests? (run|found)|\b0 (?:tests? )?passed\b|\bpass(?:ed)?\s*[:=]?\s*0\b|没有匹配|未执行|没有执行|未运行|跳过|未命中/i,
    positive: /解决了|读回一致|\bsuccess\b|# pass [1-9]\d*/i,
    negative: /# fail [1-9]\d*|\berror\b/i,
    correction: /反例|不对|撤回|推翻|纠正|错了|仍旧失败|没有解决|依然失败|无效|incorrect|regression/i,
    compared: /对照|换序|控制变量|对比|等时|compare|control group/i,
    verified: /复测|验证|已复现|retest|verified/i,
    changed: /变化|不同|已刷新|changed|differs/i,
    unchanged: /相同|仍然|依旧|未变化|unchanged/i,
  })
  if (positive && !result.includes('positive')) result.push('positive')
  if (negative && !result.includes('negative')) result.push('negative')
  if (role === 'goal' && /(怎么|如何|是否|能否|[?？])/.test(text) && result.includes('verified'))
    result.splice(result.indexOf('verified'), 1)
  if (error === 'unknown' || result.includes('skipped') || /\b0 (?:tests? )?passed\b/i.test(text))
    result.splice(0, result.length, error || 'skipped')
  else if (error === 'failure' || /不通过|未通过|无法通过|没有通过/i.test(text)) {
    if (result.includes('positive')) result.splice(result.indexOf('positive'), 1)
    if (!result.includes('negative')) result.push('negative')
  }
  if (role === 'tool' && result.includes('positive') && result.includes('negative'))
    result.splice(0, result.length, 'unknown')
  return { role, source, topic: classify(text), action: op ?? actionsFor(text), result }
}
export function localFacts(text: string) {
  return text
    .split(/[\r\n]/)
    .filter(
      (line) =>
        line.length > 3 &&
        line.length <= 360 &&
        !secret(line) &&
        !/[?？]|怎么|为何|如何|多少|请问/.test(foldChinese(line)) &&
        /(?:本机|当前|这台|环境|配置|版本|目录|路径|端口|设备|操作系统|平台|host|version|port|path|config).{0,30}(?:为|是|位于|使用|等于|默认|[=:：]|\d+\.)/i.test(
          foldChinese(line),
        ),
    )
    .slice(0, 6)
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
  const out = extraction.parse(typeof raw === 'string' ? JSON.parse(raw) : raw)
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
