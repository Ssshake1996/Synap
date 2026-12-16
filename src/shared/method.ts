import { patternSchema, patternTitle, procedure, terms, type Pattern } from './learning.js'
import { createHash } from 'node:crypto'
import { z } from 'zod'

// Only these concepts can cross the personal / team data boundary. Never interpolate user strings.
export const problems = {
  open: '跨领域对照',
  order: '单跑通过，组合执行失败',
  tests: '测试执行结果与失败目标核对',
  toolStatus: '核对工具调用的执行状态与返回正文',
  flaky: '结果不稳定或偶发失败',
  slow: '执行缓慢或超时',
  cache: '更新后仍读到旧数据',
  config: '配置与实际行为不一致',
  build: '构建或依赖解析失败',
  regression: '变更后功能回退',
  connection: '服务连接或请求失败',
  data: '数据不一致或重复',
  startup: '启动失败或端口冲突',
  resource: '资源不足或未释放',
  state: '状态未刷新或对象绑定错误',
  encoding: '编码、格式或解析异常',
  concurrency: '并发执行结果异常',
  deploy: '部署与回滚验证',
  design: '比较实现方案与代价',
}
export const conditions = {
  isolate: '可隔离初始状态',
  diagnostics: '有可信的语法诊断',
  caseList: '可核对目标用例清单',
  paired: '可按调用号配对返回并读取宿主错误标志',
  summary: '有一致的外层统计',
  replay: '可复现原问题',
  serial: '可控制并确认执行顺序',
  fixture: '可固定输入与依赖',
  observe: '可独立读取真实状态',
  clock: '能读取时序与耗时',
  compare: '有可比基线',
  reversible: '可恢复原状态',
  safe: '已获操作许可且有隔离环境',
  identity: '能识别目标对象',
  counter: '有可靠的计数或指标',
}
export const actions = {
  baseline: '保留原始失败判据并建立基线',
  pairCall: '按轮次、步骤和调用号匹配每个返回',
  readHost: '只按宿主错误标志判断工具层是否报错',
  readBody: '单独记录正文中的成败词，不把提及当作执行结论',
  compareSignals: '对比同类调用的宿主状态与正文信号',
  reloadConfig: '重新加载已核对的配置',
  invalidateEntry: '仅使目标缓存条目失效',
  renewBinding: '重新绑定已确认的目标对象',
  applyValue: '对目标应用核对过的期望值',
  patchTarget: '仅修改失败目标涉及的实现',
  recheck: '按相同判据独立复验两次，不据此推断唯一原因',
  checkValue: '用调用前声明的期望值核对同一对象的独立读回结果',
  parseDiagnostic: '定位首个语法错误并回看前段分隔符',
  locateCase: '按稳定用例标识核对失败目标与执行范围',
  inspectSuite: '分别核对进程、外层汇总与目标结果，排除嵌套引文',
  inspect: '核对实际参数与运行状态',
  logs: '对齐事件、日志与错误时序',
  assert: '检查目标是否确实执行',
  reset: '恢复相同初始状态',
  fixinput: '固定输入、版本与随机种子',
  single: '隔离运行目标',
  group: '先运行疑似前序再运行目标',
  reverse: '交换执行顺序并记录实际次序',
  wait: '用等时长等待替换前序动作',
  serial: '在相同条件下串行复测',
  parallel: '用并行对照检查竞争',
  shared: '检查共享状态、全局变量和资源清理',
  timing: '检查时间窗口、有效期和超时条件',
  independent: '转查目标自身的独立故障',
  cache: '隔离缓存，比较冷读、热读与源值',
  lookup: '核对有效配置及加载优先级',
  dependency: '比对依赖图与锁定版本',
  clean: '从干净环境重建并对照',
  binding: '核对当前绑定与预期对象',
  refresh: '刷新可用对象并重选目标',
  owner: '核对资源持有者与生命周期',
  transition: '核对前后状态及切换顺序',
  input: '缩小输入并检查边界值',
  syntax: '检查编码、类型及序列化往返',
  request: '用相同输入对比请求与响应契约',
  stages: '分段计时并定位最慢环节',
  resources: '比较资源峰值和释放后的占用',
  change: '逐项还原变更，保留单一变量',
  sample: '按相同负载重复抽样',
  consistency: '独立读取并核对源与目标值',
  duplicate: '对同一输入重放并检查副作用次数',
  minimal: '构造最小可复现用例',
  compare: '在相同目标和预算下比较备选路径',
  checkrisk: '比较风险、成本和可逆性',
  rerun: '复测原失败场景及对照组',
  rollback: '恢复已知稳定状态并核验',
  pause: '停止归因，补齐证据',
  limit: '收窄适用范围，保留反例',
}
export const observations = {
  onlyGroup: '仅前序组稳定失败',
  textConflict: '正文含失败词但宿主未报错',
  silentError: '宿主报错但正文缺少失败词',
  diagnostic: '存在语法诊断',
  targetFailed: '个别目标失败',
  nested: '汇总与断言引文混杂',
  waitFails: '等时等待也能复现',
  singleFails: '单独运行也失败',
  parallelOnly: '只有并行失败',
  same: '处理前后无差异',
  different: '对照组存在稳定差异',
  mismatch: '实际值与预期不符',
  match: '实际值与预期一致',
  stale: '源值已更新但读值仍旧',
  skipped: '目标没有执行',
  unstable: '复测结论不一致',
  failed: '原始问题仍可复现',
  passed: '原始问题已无法复现',
  timeout: '耗时超过限制',
  growing: '资源或副作用持续增加',
  after: '仅变更后失败',
  unknown: '证据不足或无法控制变量',
  cost: '结果等价但代价有显著差异',
}
export const verifications = {
  reproduce: '重复对照能稳定区分各组，确认目标已执行',
  syntaxClean: '在同样输入下检查首条语法诊断是否消失',
  reconcile: '逐项复核调用配对与错误标志，业务成败须独立验证',
  suiteCounts: '核对外层计数和实际退出状态',
  targets: '相同目标逐项核对，分列跳过、取消和新增',
  original: '原失败用例与对照组均通过，未跳过测试',
  readback: '独立读回与预期一致，重复操作后仍成立',
  count: '重放后只有预期次数的副作用',
  baseline: '同等负载下达到事先定义的基线',
  reversible: '恢复后原有行为和数据一致',
  compare: '同一评价口径下分别复核各方案结果与代价',
}
export const stops = {
  unknown: '无法复现或证据不全时停止归因',
  unstable: '对照结果不稳定时不下结论',
  order: '实际顺序不可控时不作顺序归因',
  unsafe: '未获许可或无法恢复时停止',
  incomparable: '条件不可比时不作优劣判断',
}
export const dictionary = { problems, conditions, actions, observations, verifications, stops }
const choice = <T extends Record<string, string>>(o: T) =>
  z.enum(Object.keys(o) as [keyof T & string, ...(keyof T & string)[]])
const unique = (values: unknown[]) => new Set(values).size === values.length
export const problem = choice(problems)
export const repairAction = z.enum([
  'reloadConfig',
  'invalidateEntry',
  'renewBinding',
  'applyValue',
  'patchTarget',
])
export type RepairAction = z.infer<typeof repairAction>
export const recovery = z.strictObject({ ineffective: repairAction.nullable(), correction: repairAction })
type Recovery = z.infer<typeof recovery>
const repairTopics: Record<RepairAction, string[]> = {
  reloadConfig: ['config'],
  invalidateEntry: ['cache'],
  renewBinding: ['state'],
  applyValue: ['state', 'config', 'cache', 'data'],
  patchTarget: ['tests'],
}
// A recovery is a constrained recipe. The failed attempt must never become an instruction.
export function recoveryMethod(topic: z.infer<typeof problem>, r: Recovery) {
  const tests = topic === 'tests'
  return {
    problem: topic,
    preconditions: ['identity', tests ? 'caseList' : 'observe', 'safe'],
    steps: [tests ? 'locateCase' : 'checkValue', r.correction, 'recheck'],
    branches: [
      { when: tests ? 'targetFailed' : 'mismatch', then: r.correction },
      { when: 'unstable', then: 'pause' },
    ],
    verify: tests ? 'targets' : 'readback',
    stop: 'unsafe',
    recovery: r,
  }
}
export function comparisonMethod(pattern: Pattern) {
  return {
    problem: 'open',
    pattern,
    preconditions: [
      'identity',
      'isolate',
      'fixture',
      'observe',
      'compare',
      'safe',
      ...(pattern.factor === 'arrival'
        ? ['serial']
        : ['age', 'boundary'].includes(pattern.factor)
          ? ['clock']
          : []),
      ...(pattern.measure === 'count' ? ['counter'] : []),
    ],
    steps: ['baseline', 'inspect', 'reset', 'change', 'inspect', 'compare'],
    branches: [
      { when: 'different', then: 'limit' },
      { when: 'same', then: 'pause' },
      { when: 'unstable', then: 'pause' },
    ],
    verify: 'compare',
    stop: 'incomparable',
  }
}
export const methodSchema = z
  .strictObject({
    problem,
    pattern: patternSchema.optional(),
    recovery: recovery.optional(),
    preconditions: z.array(choice(conditions)).min(1).max(8).refine(unique),
    steps: z.array(choice(actions)).min(2).max(10),
    branches: z
      .array(z.strictObject({ when: choice(observations), then: choice(actions) }))
      .min(1)
      .max(6)
      .refine((b) => unique(b.map((x) => x.when))),
    verify: choice(verifications),
    stop: choice(stops),
  })
  .superRefine((m, c) => {
    if (m.pattern || m.problem === 'open') {
      const expected = m.pattern && comparisonMethod(m.pattern)
      if (
        !expected ||
        m.problem !== 'open' ||
        m.recovery ||
        m.verify !== expected.verify ||
        m.stop !== expected.stop ||
        m.steps.join() !== expected.steps.join() ||
        [...m.preconditions].sort().join() !== expected.preconditions.sort().join() ||
        m.branches.length !== expected.branches.length ||
        expected.branches.some((b) => !m.branches.some((x) => x.when === b.when && x.then === b.then))
      )
        c.addIssue({ code: 'custom', message: '对照必须保留固定初态、两组读回和停止条件' })
    } else if (m.preconditions.length > 6) c.addIssue({ code: 'custom', message: '前提过多' })
    else if (!unique(m.steps)) c.addIssue({ code: 'custom', message: '缺少重复操作的对照契约' })
    if (m.recovery) {
      const expected = recoveryMethod(m.problem, m.recovery)
      const { ineffective, correction } = m.recovery
      if (
        ineffective === correction ||
        !repairTopics[correction].includes(m.problem) ||
        (ineffective && !repairTopics[ineffective].includes(m.problem)) ||
        m.verify !== expected.verify ||
        m.stop !== expected.stop ||
        m.steps.join() !== expected.steps.join() ||
        [...m.preconditions].sort().join() !== expected.preconditions.sort().join() ||
        m.branches.length !== expected.branches.length ||
        expected.branches.some((b) => !m.branches.some((x) => x.when === b.when && x.then === b.then))
      )
        c.addIssue({ code: 'custom', message: '修正方法必须保留原判据、复验及授权边界' })
    } else if (
      [...m.steps, ...m.branches.map((b) => b.then)].some(
        (k) => k === 'recheck' || repairAction.safeParse(k).success,
      )
    ) {
      c.addIssue({ code: 'custom', message: '修正动作须附带对照证据结构' })
    }
    const auditSteps = new Set(['pairCall', 'readHost', 'readBody', 'compareSignals'])
    const auditBranches = new Set(['textConflict', 'silentError'])
    if (m.problem === 'toolStatus') {
      if (
        m.preconditions.length !== 1 ||
        !m.preconditions.includes('paired') ||
        !m.steps.includes('readHost') ||
        !m.steps.includes('readBody') ||
        m.steps.some((a) => !auditSteps.has(a)) ||
        m.branches.some(
          (b) => !auditBranches.has(b.when) || !['pause', 'limit', 'readHost'].includes(b.then),
        ) ||
        m.verify !== 'reconcile' ||
        m.stop !== 'unknown'
      )
        c.addIssue({ code: 'custom', message: '工具核验限于可配对的执行证据，不能推断业务结果' })
    } else if (
      m.preconditions.includes('paired') ||
      m.verify === 'reconcile' ||
      m.steps.some((a) => auditSteps.has(a)) ||
      m.branches.some((b) => auditBranches.has(b.when) || auditSteps.has(b.then))
    ) {
      c.addIssue({ code: 'custom', message: '工具状态不能充当业务验证' })
    }
    if ((m.steps.includes('reverse') || m.steps.includes('group')) && !m.preconditions.includes('serial'))
      c.addIssue({ code: 'custom', message: '顺序对照须声明串行前提' })
    if (m.steps.includes('wait') && !m.preconditions.includes('clock'))
      c.addIssue({ code: 'custom', message: '等待对照须声明时序前提' })
    if (m.verify === 'compare' && !m.preconditions.includes('compare'))
      c.addIssue({ code: 'custom', message: '比较须有基线' })
  })
export type Method = z.infer<typeof methodSchema>
export type Problem = Method['problem']
export const published = z.strictObject({ id: z.uuid(), revision: z.int().positive(), method: methodSchema })
export type Published = z.infer<typeof published>
export const fingerprint = z.string().regex(/^[0-9a-f]{64}$/)
export const reason = z.enum(['outdated', 'wrong', 'missing_condition', 'privacy', 'evidence_lost'])
export const proposal = z.strictObject({
  requestId: z.uuid(),
  verifiedAt: z.int().nonnegative().optional(),
  method: methodSchema,
  base: z.strictObject({ id: z.uuid(), revision: z.int().positive() }).optional(),
})
export type Proposal = z.infer<typeof proposal>
export function sha(s: string) {
  return createHash('sha256').update(s).digest('hex')
}
export const dictVersion = sha(JSON.stringify(dictionary))
export function canonical(input: Method) {
  const m = methodSchema.parse(input)
  m.preconditions.sort()
  m.branches.sort((a, b) => (a.when < b.when ? -1 : 1))
  return m
}
export function fp(m: Method) {
  return sha(JSON.stringify(canonical(m)))
}
export function describe(m: Method) {
  return {
    title: m.pattern ? patternTitle(m.pattern) : problems[m.problem],
    ...(m.recovery
      ? {
          counterexample: m.recovery.ineffective
            ? actions[m.recovery.ineffective] + '后原判据仍失败，不能泛化为一律无效'
            : '未观察到其他失败尝试',
        }
      : {}),
    requires: m.preconditions.map((k) => conditions[k]),
    steps: m.pattern ? procedure(m.pattern) : m.steps.map((k) => actions[k]),
    branches: m.branches.map((b) => observations[b.when] + ' → ' + actions[b.then]),
    verify: verifications[m.verify],
    stop: stops[m.stop],
  }
}
export function render(m: Method) {
  const d = describe(m)
  return [
    d.title,
    '前提 ' + d.requires.join('、'),
    '步骤 ' + d.steps.join(' → '),
    ...(d.counterexample ? ['反例边界 ' + d.counterexample] : []),
    ...d.branches,
    '验证 ' + d.verify,
    '边界 ' + d.stop,
  ].join('\n')
}
export function methodTerms(m: Method) {
  return [
    m.problem,
    ...terms(m.pattern ?? {}),
    ...m.preconditions,
    ...m.steps,
    ...m.branches.flatMap((b) => [b.when, b.then]),
    m.verify,
    m.stop,
  ]
}
export const updateRow = z.strictObject({
  n: z.int().positive(),
  id: z.uuid(),
  revision: z.int().positive(),
  kind: z.enum(['publish', 'hide', 'delete']),
  method: methodSchema.nullable(),
  banned: z.array(fingerprint),
  retryAt: z.record(fingerprint, z.int().nonnegative()).optional(),
})
export const batchSchema = z.strictObject({
  epoch: z.uuid(),
  through: z.int().nonnegative(),
  more: z.boolean(),
  changes: z.array(updateRow),
})
export type Batch = z.infer<typeof batchSchema>
export function checkUrl(raw: string) {
  const u = new URL(raw)
  if (u.username || u.password || u.search || u.hash || !['https:', 'http:'].includes(u.protocol))
    throw Error('invalid endpoint')
  if (u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    throw Error('HTTPS required outside loopback')
  return u.href.replace(/\/$/, '')
}
