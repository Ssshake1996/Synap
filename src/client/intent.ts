import {
  classify,
  conditions,
  actions,
  observations,
  stops,
  verifications,
  problems,
  type Problem,
  type Method,
} from '../shared/method.js'
import { requestGoal, key, type Goal, type Plan, type Step, type Action } from '../shared/plan.js'
import { language, speculative, testResult } from '../shared/language.js'
import { actionsFor } from './observe.js'
const tests = {
  single: /单跑|单独(?:跑|执行|运行)|独跑/,
  group: /整组|组合|一起跑|前序|成组/,
  wait: /等时|相同(?:的)?时长|等量等待|同样久|等待.{0,5}同样|只等|只等待/,
}
function analyze(s: string) {
  const seen = { single: new Set<string>(), group: new Set<string>(), wait: new Set<string>() }
  let confirmedCache = false,
    exclusive = false,
    conflict = false,
    previousRole: keyof typeof tests | null = null
  const invalid =
    /(?:未|没(?:有)?|并未)(?:真正|实际)?(?:执行|运行|跑|命中)(?:了)?(?:目标|用例)|(?:目标|用例).{0,4}(?:没跑|未执行|跳过|没执行)/.test(
      s,
    )
  // A hypothesis or quotation governs its sentence, including comma-separated subclauses.
  for (const sentence of s.split(/[。!;\n]|(?<=\?)/)) {
    previousRole = null
    let unconfirmed = false
    for (const c of sentence
      .split(/[,]|但是|然而/)
      .map((x) => x.trim())
      .filter(Boolean)) {
      if (/^(?:实测|已验证|实际结果|已确认)/.test(c)) unconfirmed = false
      if (speculative.test(c) || /吗$|不见得|有待验证/.test(c)) unconfirmed = true
      const marks = Object.entries(tests)
        .map(([role, re]): [keyof typeof tests, number] => [role as keyof typeof tests, c.search(re)])
        .filter(([, p]) => p >= 0)
        .sort((a, b) => a[1] - b[1])
      // Only inherit a subject when the adjacent clause explicitly numbers a repeat.
      if (!marks.length && previousRole && /^(?:第?[一二三四五六七八九\d]+次|再一次|另一次|复测)/.test(c))
        marks.push([previousRole, 0])
      previousRole = marks.at(-1)?.[0] ?? null
      if (unconfirmed || invalid || c.endsWith('?')) continue
      if (
        !/未|没|否认|并非|不曾|不是/.test(c) &&
        /已(?:经)?(?:验证|确认|观察到).{0,10}(?:缓存命中|读到旧值)/.test(c)
      )
        confirmedCache = true
      for (const [i, [role, start]] of marks.entries()) {
        if (
          /(?:并非|不是|(?:没(?:有)?|未|无法)(?:实际|真正)?(?:做|跑|执行|进行|尝试)(?:过)?)$/.test(
            c.slice(0, start),
          )
        )
          continue
        const part = c.slice(start, marks[i + 1]?.[1])
        if (/(?:不是|并非|不一定)(?:每次|总是)|偶尔|时而|并不稳定/.test(part)) conflict = true
        const value = testResult(part)
        if (value === 'conflict') conflict = true
        else if (value !== 'unknown') seen[role].add(value)
        if (/时好时坏|有时.{0,6}有时|一次.{0,7}一次|忽过忽败/.test(part)) conflict = true
        if (role === 'group' && value === 'fail' && /(仅|只有|唯独).{0,5}(前序|整组|组合)/.test(c))
          exclusive = true
      }
    }
  }
  conflict ||= Object.values(seen).some((set) => set.size > 1) || (exclusive && seen.wait.has('fail'))
  const noOrder =
    /(?:没(?:有)?办法|无法|不能).{0,10}(?:次序|先后|顺序)|(?:先后|次序|顺序).{0,5}(?:不能保证|不受控制)/.test(
      s,
    ) ||
    /(?:无[法从]|不能|不可|不允许|没法|没能|未能|难以).{0,7}(?:控制|保证|固定|确定|确认|指定|串行).{0,8}(?:顺序|次序|执行|串行)|(?:顺序|次序).{0,7}(?:不可控|无法|不确定|不能|未确认|没有保证|随机)|只能并行/.test(
      s,
    )
  const noCache =
    /(?:不|没)用缓存|无缓存路径|(?:已)?绕开了?缓存|缓存未命中且未参与/.test(s) ||
    /(没(?:有)?|未|不|绕开|绕过|禁用|停用|关闭|不走|未走|排除|跳过|不经过)(?:使用|启用|经过|走|涉及|了)?(?:任何)?缓存|缓存.{0,4}(?:关闭|禁用|停用|未启用|没(?:有)?参与|不参与|未参与|未使用|已排除|被绕过)/.test(
      s,
    )

  const when = seen.single.has('fail')
    ? 'singleFails'
    : seen.wait.has('fail')
      ? 'waitFails'
      : exclusive || (seen.wait.has('ok') && seen.single.has('ok') && seen.group.has('fail'))
        ? 'onlyGroup'
        : undefined
  return { when, noOrder, noCache, conflict, invalid, confirmedCache }
}
function testsAsked(text: string) {
  const parts = text.split(/只(?:想|问|需要|关心|希望|看|关注)|仅(?:需|问|看|关注)/).at(-1)!
  const found = new Set<string>()
  for (const s of parts.split(/[。?；;，,\n]|但(?:是)?|而是|并且|以及|还要|又要/)) {
    if (/^\s*(?:不需要|别|不要|不用|无需|不问|不关心|不想|不必|并非要|不是要)/.test(s)) continue
    if (
      /汇总|总数|计数|零通过|执行了几|执行数量|(?:有没有|是否|到底|实际|真的).{0,6}(?:跑|执行)|(?:跑了|执行了)多少/.test(
        s,
      )
    )
      found.add('nested')
    if (/哪[些个]|标识|名单|失败目标|失败项|逐项|(?:定位|具体).{0,5}(?:目标|用例)/.test(s))
      found.add('targetFailed')
  }
  return found
}
export function missingConditions(text: string) {
  text = language(text)
  const unavailable = /(?:无法|不能|不可|没有条件|不支持)/
  const checks: [keyof typeof conditions, RegExp][] = [
    ['clock', /(?:分段)?计时|测时|读取时钟/],
    ['observe', /(?:独立)?(?:读回|回读|读取源值)/],
    ['identity', /确定目标|确认对象/],
    ['serial', /控制(?:执行)?顺序|串行/],
    ['safe', /授权操作|隔离环境/],
  ]
  return checks
    .filter(([, p]) => new RegExp(unavailable.source + '.{0,5}(?:' + p.source + ')').test(text))
    .map(([k]) => k)
}
// Only explicit follow-ups may apply a new observation to a previously delivered hop.
export function continuedObservation(text: string) {
  text = language(text)
  if (
    speculative.test(text) ||
    /未再|没再|是错的|超时(?:配置|阈值|时长|参数|设置|限制|策略)|未触发|无超时|没发生|没有触发|未出现|未见|不能说/.test(
      text,
    ) ||
    !/继续|按上一步|接上一步|按刚才|接下来|下一步/.test(text) ||
    /误报|推翻|不成立|引用|举例|错了|是否|确认一下|(?:超时|阈值|时限|限制|不一致)(?:了|了么|吗|了吗|么)?[?？]|没超过|没有超时|过期说法/.test(
      text,
    ) ||
    /猜测|可能|假设|如果|尚未|未确认|没有|并未|不能确定|是否|无法控制|不再|不要|跳过|不查|不问|未超过|未超时|未复现|未发生|未发现|不超时|不超过|未超出|没超时|未见|否认|并非|不是|换个问题/.test(
      text,
    )
  )
    return
  const matches: Method['branches'][number]['when'][] = []
  if (
    /(?:实测|已确认|已测得|测得|已验证).{0,12}(?:超时|(?:超过|超出|大于)(?:时限|限制|截止时间|阈值))/.test(
      text,
    )
  )
    matches.push('timeout')
  if (/(?:实测|已确认|已验证).{0,8}(?:读回|回读).{0,5}不一致/.test(text)) matches.push('mismatch')
  if (/(?:实测|已确认|已验证).{0,5}源值已更新.{0,8}(?:仍读到旧值|读值仍旧)/.test(text)) matches.push('stale')
  return matches.length === 1 ? matches[0] : undefined
}
export function intents(input: string): Goal[] {
  const text = language(input.slice(-8192)),
    a = analyze(text)
  const topics = classify(text),
    result: Goal[] = []
  const word = actionsFor(text).slice(0, 8)
  const mixed = /多(?:个|种)?时钟|混合时钟|跨时钟|不同.{0,5}时钟/.test(text)
  const single = /只看当前一步|仅问第一步|只问第一步/.test(text)
  const skipSlow =
    /(?:先?别|不要|无需|不必|不用|不)(?:问|查|用|管|考虑|检查|看|涉及|分析|是|排查).{0,3}(?:超时|耗时)/.test(
      text,
    )
  const noCache =
    a.noCache || /(?:先?别|不要|无需|不必|不用|不)(?:问|查|管|考虑|检查|看|分析|排查).{0,3}缓存/.test(text)
  const exclude = [
    ...(a.noOrder ? ['order'] : []),
    ...(noCache ? ['cache'] : []),
    ...(skipSlow ? ['slow'] : []),
  ]
  const missing = missingConditions(text)
  function add(problem: Problem, when?: string, conditional = false) {
    if (!exclude.includes(problem) && !result.some((x) => x.problem === problem && x.when === when))
      result.push(
        requestGoal.parse({ problem, when, actions: word, conditional, single, mixed, exclude, missing }),
      )
  }
  if (topics.includes('toolStatus') && !/(不问|不查|无需|跳过).{0,5}(工具|宿主)/.test(text)) {
    const missing =
      /(?:正文|返回|文本).{0,5}(?:没有|未含|不含|无|没出现|未出现).{0,4}(?:失败|错误|error)/i.test(text)
    const reported =
      !missing && /(?:正文|返回|文本).{0,12}(?:含|有|写着|出现).{0,6}(?:失败|错误|error)/i.test(text)
    const clear =
      /(?:宿主|工具)(?:端|层|自身|本身|调用|执行)?(?:未|没|没有|并未)(?:报错|失败)|isError\s*[:=]\s*false/i.test(
        text,
      )
    const silent = !clear && /(?:宿主|工具)(?:已)?报错|isError\s*[:=]\s*true/i.test(text) && missing
    const uncertain = speculative.test(text) || /(?:报错|失败)了?吗?\?/.test(text)
    add(
      'toolStatus',
      uncertain ? undefined : reported && clear ? 'textConflict' : silent ? 'silentError' : undefined,
    )
  }
  if (topics.includes('order') || a.when) {
    if (a.conflict || a.invalid) return []
    add('order', a.when)
    if (!a.noOrder && (a.when === 'onlyGroup' || single)) return result
  }
  const testIntent = /测试|用例|套件|断言|TAP\b/i.test(text) ? testsAsked(text) : new Set<string>()
  for (const t of testIntent) add('tests', t)
  for (const problem of topics) {
    if (problem === 'order' || problem === 'toolStatus' || (problem === 'tests' && testIntent.size)) continue
    if (
      problem === 'state' &&
      topics.includes('toolStatus') &&
      !/探头|设备|绑定|刷新|切换|旧编号|业务状态/.test(text)
    )
      continue
    if (problem === 'slow' && a.when === 'waitFails' && !a.noOrder) continue
    if (problem === 'cache') {
      add(problem, undefined, !a.confirmedCache)
    } else if (problem === 'build' && /TS1005|语法|括号/i.test(text)) add(problem, 'diagnostic')
    else if (problem === 'flaky' && /用时超过限制|超过期限|已经超时/.test(text)) add(problem, 'timeout')
    else if (
      problem === 'regression' &&
      /升级后才失败|仅变更后失败|变更后才复现/.test(text) &&
      /旧版本通过|恢复后通过|原版正常/.test(text)
    )
      add(problem, 'after')
    else if (problem === 'connection' && /返回值与约定不符|响应不符合契约/.test(text))
      add(problem, 'mismatch')
    else if (problem === 'data' && testIntent.size && !/写入|数据/.test(text)) continue
    else add(problem)
  }
  return result.slice(0, 3)
}
const brief: Partial<Record<keyof typeof conditions, string>> = {
  serial: '顺序可控',
  isolate: '可隔离',
  compare: '有基线',
  observe: '可独立读回',
  clock: '可计时',
  counter: '可计数',
  fixture: '输入固定',
  safe: '已授权且隔离',
}
const check: Partial<Record<Method['verify'], string>> = {
  reproduce: '复现且目标确已执行',
  baseline: '同负载达基线',
  readback: '独立读回一致',
}
const halt: Partial<Record<Method['stop'], string>> = {
  unknown: '证据不足即停',
  order: '顺序失控即停',
  incomparable: '不可比即停',
}
const act: Partial<Record<Action, string>> = {
  timing: '查时间窗口与超时',
  logs: '核对分段日志',
  stages: '分段计时',
  consistency: '核对源值与读值',
}
function line(s: Step) {
  const m = s.item.method
  if (m.problem === 'config' && m.steps.includes('request'))
    return '[排查] 同一目标只变一个参数，按 A/B/A/B 对照受理状态。受理不代表修复，须另验业务目标。无法控制变量即停。'
  if (m.recovery) {
    const r = m.recovery
    return (
      '[' +
      key(s.item) +
      '] ' +
      (s.conditional ? '若缓存随时龄变化，' : '') +
      (m.problem === 'tests' ? '核对同一套用例' : '独立读回同一目标') +
      '。' +
      (r.ineffective ? '曾' + actions[r.ineffective] + '仍失败。' : '') +
      (s.when === 'unstable'
        ? '结果不稳即停。'
        : '确认不符且获准隔离操作才考虑' + actions[r.correction] + '，原判据复验两次。') +
      '无权限或不可恢复即停。'
    )
  }
  if (m.problem === 'toolStatus') {
    const b = m.branches.find((b) => b.when === s.when) ?? m.branches[0]
    return (
      '[' +
      key(s.item) +
      '] ' +
      conditions.paired +
      '。' +
      actions.readHost +
      '。' +
      actions.readBody +
      '。若' +
      observations[b.when] +
      '→' +
      actions[b.then] +
      '。' +
      verifications.reconcile +
      '。' +
      stops.unknown
    )
  }
  const branch = s.when
    ? observations[s.when] + '→' + (act[s.action] ?? actions[s.action])
    : s.via !== 'field' || s.conditional
      ? (act[s.action] ?? actions[s.action])
      : actions[m.steps[0]] + '；若' + observations[m.branches[0].when] + '→' + actions[m.branches[0].then]
  return (
    '[' +
    key(s.item) +
    '] ' +
    (s.conditional ? (m.problem === 'cache' ? '若缓存参与且随时龄变化，' : '待证，') : '') +
    branch +
    '。需' +
    m.preconditions.map((k) => brief[k] ?? conditions[k]).join('、') +
    '。验' +
    (check[m.verify] ?? verifications[m.verify]) +
    '。' +
    (halt[m.stop] ?? stops[m.stop])
  )
}
export const use = (s: Step) => [key(s.item), s.when, s.action, s.conditional].join('/')
export function compact(plan: Plan, seen: Set<string>, blocked: (r: Step) => boolean) {
  const chosen = new Map<string, Step>()
  let text = '团队参考，先核前提，不授权操作，不作事实或新证据。'
  const closed = new Set<number>()
  // Preserve an observed transition and its prerequisites before spending bytes on speculative goals.
  for (const conditional of [false, true])
    for (let depth = 0; depth < 3; depth++)
      for (const [i, p] of plan.paths.entries()) {
        if (!!p.steps[depth]?.conditional !== conditional) continue
        if (closed.has(i) || !p.steps[depth] || (depth && p.reason === 'parallel')) continue
        const batch = p.reason === 'parallel' ? p.steps : [p.steps[depth]]
        if (batch.some(blocked)) {
          closed.add(i)
          continue
        }
        const next = batch.filter((x) => !chosen.has(use(x)) && !seen.has(use(x)))
        const out = text + next.map((s) => '\n' + line(s)).join('')
        if (Buffer.byteLength(out) > 600 || chosen.size + next.length > 3) {
          closed.add(i)
          continue
        }
        text = out
        for (const s of next) chosen.set(use(s), s)
      }
  if (chosen.size) {
    const head = text.split('\n')[0]
    const printed = new Set(chosen.keys())
    text =
      head +
      plan.paths
        .flatMap((p) => p.steps.filter((s) => printed.delete(use(s))).map((s) => '\n' + line(s)))
        .join('')
  }
  return { text: chosen.size ? text : '', chosen }
}
