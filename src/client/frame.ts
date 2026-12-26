import { z } from 'zod'
import { problem, conditions, actions } from '../shared/method.js'
import { requestGoal, branch, type Goal } from '../shared/plan.js'
import { facet, terms, factors, measures, scopes, directions, symbols } from '../shared/learning.js'

const missing = z.array(z.enum(Object.keys(conditions) as (keyof typeof conditions)[])).max(6)
const assertion = z.enum(['observed', 'hypothesis', 'question', 'denied', 'quoted', 'retracted'])
const claim = z.strictObject({ when: branch, kind: assertion })
export const semanticFrame = z.strictObject({
  goals: z
    .array(
      z.strictObject({
        problem: problem.optional(),
        facets: facet.optional(),
        kind: assertion,
        when: branch.optional(),
        actions: z
          .array(z.enum(Object.keys(actions) as (keyof typeof actions)[]))
          .max(8)
          .optional(),
        missing: missing.optional(),
        exclude: z.array(problem).max(4).optional(),
        mixed: z.boolean().optional(),
      }),
    )
    .max(6),
  continuation: claim.optional(),
  reset: z.boolean().optional(),
  missing: missing.optional(),
  exclude: z.array(problem).max(4).optional(),
  correction: problem.optional(),
  factLines: z.array(z.int().min(1).max(128)).max(4).optional(),
})
export type Frame = z.infer<typeof semanticFrame>
export const guidance =
  '处理开发、数据库、服务排障或明确本机事实时，先调用一次 synap_context，根据上下文提炼中英混合语义。禁止发送原文、命令、实例、路径、凭证。召回仅供核对，不代表事实、授权或独立证据。'
export const compositionGuide =
  '先判断问题是否需要这种方法，逐项核对适用条件和接口。assembled 表示各步骤分别获得支持，整体尚未验证。条件吻合且依赖齐全，可提出待验证的试验，列出每个 steps 的 value 作为前置检查，再以主体的 value 作最后检查。同级前提无先后要求。缺失、冲突或无关时停止。未获授权不得执行，缺少独立实测不得宣称通过。'
export const frameInstruction =
  `concepts 可选。对陌生问题，把当前明确询问的操作或验收目标用一到四个短方法名表达，可用同义说法，不受 topics 限制。不含项目、版本、实例、原句或猜测。若返回 methodOptions，只选语义确实相符的名称再查一次，无关时停止。` +
  `observations 仅记录用户当前原话中有关适用条件的短语，condition 按原词填写，不含主体、确认语或附加解释。用户明确确认的前提用 observed，推测、询问、否认、引述和撤回分别标注对应角色，禁止把假设当作事实。无则 []。` +
  `提取当前消息的检索条件，不回答问题，不补写下一步。先保留已实测的现象，再逐项保留独立追问。每个目标只放在最贴切的一个数组，其余数组必须 []。quoted 引述、denied 否定、retracted 撤回和没执行的操作不作为目标。仅有这些信息时全部为空。observed=实测，question=询问，hypothesis=猜测或 if；提问中的真实观察仍为 observed。
testOrder：涉及测试前后顺序、单跑和组跑差异、等时等待时，把同一实验的结果合写一条。alone=单独运行，afterPredecessor=有前序或组跑，equalWait=只等相同时间替代前序。绿、通过、works 是 pass，红、失败是 fail。没测、假设或没说用 unknown，不能从一组推断另一组。排查方向另列在 topics。
commands：只列明确执行或直接询问的原操作。PG 的 pending_restart、SHOW、pg_reload_conf() 分别是读标记、读配置、发信号。nginx -t 只检查，-s reload 才重载。status 不等于 restart。信号不证明生效，命令问题不加泛化主题。
comparisons：事件机制一条合写变量、测量、范围和实测变化，未知填 none。到达先后 arrival，跨界 boundary，重放次数 repetitions；可见版本 revision，业务日 date，副作用次数 count；全量 snapshot，增量 delta，独立记录 record，事务 transaction。
topics：其他问题一题一条，如执行慢或超时 slow，缓存 cache，测试报告计数 testReport。无独立实测结果用 none。
missing：明确缺少的能力，如无法控制顺序用 serial，不指还没测量。controls 通常为空，只有用户明确要求禁查、纠正库内方法、继续上次实测、换题或记录本机事实时才用。`

// Model labels are local. Only the shared protocol IDs enter a retrieval request.
const optionalKeys = <T extends object>(values: T) =>
  ['none', ...(Object.keys(values) as (keyof T & string)[])] as const
const outcomeLabels: Record<string, string> = {
  passed: 'originalIssueResolved',
  failed: 'originalIssueReproduced',
}
const outcomes = new Map(
  branch.options
    .filter((k) => !['waitFails', 'onlyGroup', 'singleFails'].includes(k))
    .map((k) => [outcomeLabels[k] ?? k, k]),
)
const commands: Record<keyof typeof symbols, string> = {
  pgShow: 'SHOW',
  pgPending: 'pg_settings.pending_restart',
  pgReload: 'pg_reload_conf()',
  nginxCheck: 'nginx -t',
  nginxReload: 'nginx -s reload',
  unitStatus: 'systemctl status',
  unitRestart: 'systemctl restart',
}
const names = new Map((Object.keys(commands) as (keyof typeof symbols)[]).map((k) => [commands[k], k]))
const role = assertion
const subjects = new Map(
  problem.options
    .filter((k) => k !== 'open' && k !== 'order')
    .map((k) => [k === 'tests' ? 'testReport' : k, k]),
)
const trial = z.enum(['unknown', 'pass', 'fail'])
const switches = [
  'reset',
  ...problem.options.map((k) => 'exclude:' + k),
  ...problem.options.map((k) => 'correction:' + k),
  ...branch.options.map((k) => 'continue:' + k),
  ...Array.from({ length: 32 }, (_, i) => 'fact:' + (i + 1)),
]
export const toolArgs = z.strictObject({
  purpose: z
    .enum(['auto', 'explain', 'diagnose', 'compare'])
    .optional()
    .describe('只问词义填 explain，多种释义需消歧。排查填 diagnose，对照填 compare。'),
  concepts: z
    .array(z.string().trim().min(1).max(32))
    .max(4)
    .optional()
    .describe(
      '当前实际目标的方法短名或可迁移的抽象角色和检查动作。勿填实例、编号、路径和日志。二次选择时只允许与当前对象和目的相符的候选原名。相似的通用动作不足以证明相关，无匹配请填 []。',
    ),
  observations: z
    .array(z.strictObject({ role: assertion, condition: z.string().trim().min(1).max(48) }))
    .max(6)
    .optional(),
  testOrder: z
    .array(z.strictObject({ role, alone: trial, afterPredecessor: trial, equalWait: trial }))
    .max(1),
  commands: z.array(z.enum([...names.keys()])).max(4),
  comparisons: z
    .array(
      z.strictObject({
        role,
        factor: z.enum(optionalKeys(factors)),
        measure: z.enum(optionalKeys(measures)),
        scope: z.enum(optionalKeys(scopes)),
        change: z.enum([...optionalKeys(directions), 'unchanged'] as const),
      }),
    )
    .max(4),
  topics: z
    .array(
      z.strictObject({
        role,
        problem: z.enum([...subjects.keys()]),
        result: z.enum(['none', ...outcomes.keys()]),
      }),
    )
    .max(6),
  missing,
  controls: z.array(z.enum(switches)).max(4),
})

export function decodeFrame(raw: unknown): Frame | undefined {
  const checked = toolArgs.safeParse(raw)
  if (!checked.success) return
  const input = checked.data
  const frame: Frame = { goals: [] }
  if (input.missing.length) frame.missing = [...new Set(input.missing)]
  // Only enumerated switch labels can reach this point.
  for (const label of new Set(input.controls)) {
    const [name, value] = label.split(':')
    switch (name) {
      case 'reset':
        frame.reset = true
        break
      case 'exclude':
        ;(frame.exclude ??= []).push(problem.parse(value))
        break
      case 'correction':
        if (frame.correction) return
        frame.correction = problem.parse(value)
        break
      case 'fact':
        ;(frame.factLines ??= []).push(Number(value))
        break
      case 'continue':
        if (frame.continuation || frame.reset) return
        frame.continuation = { kind: 'observed', when: branch.parse(value) }
        break
    }
  }
  if (frame.continuation && frame.reset) return
  for (const { role, alone, afterPredecessor, equalWait } of input.testOrder) {
    // A control outcome is not a diagnosis. Never infer an unreported run.
    let when: z.infer<typeof branch> | undefined
    if (role === 'observed') {
      if (alone === 'fail') when = 'singleFails'
      else if (afterPredecessor === 'fail' && equalWait === 'pass') when = 'onlyGroup'
      else if (equalWait === 'fail' && afterPredecessor !== 'pass') when = 'waitFails'
    }
    frame.goals.push({ problem: 'order', kind: role, when })
  }
  for (const topic of input.topics) {
    const problem = subjects.get(topic.problem)!
    const when = outcomes.get(topic.result)
    if ((when === 'textConflict' || when === 'silentError') && problem !== 'toolStatus') return
    frame.goals.push({ problem, kind: topic.role, when })
  }
  // A named command is a reference to a catalogue entry, never proof it ran.
  for (const operation of input.commands)
    frame.goals.push({ kind: 'question', facets: { operation: names.get(operation)! } })
  for (const { role, factor, measure, scope, change } of input.comparisons) {
    if (factor === 'none' && measure === 'none' && scope === 'none') {
      if (
        ['denied', 'quoted', 'retracted'].includes(role) &&
        !frame.goals.length &&
        input.comparisons.length === 1
      )
        continue
      return
    }
    const facets: z.infer<typeof facet> = {}
    if (factor !== 'none') facets.factor = factor
    if (measure !== 'none') facets.measure = measure
    if (scope !== 'none') facets.scope = scope
    // A change in input order alone is not a measured change in the output.
    if (facets.measure && change !== 'none' && change !== 'unchanged') facets.direction = change
    frame.goals.push({
      kind: role,
      facets,
      when: facets.measure && change === 'unchanged' ? 'same' : undefined,
    })
  }
  // No positive target remains to justify a control accompanying only a
  // quotation, denial or retraction. Preserve vetoes, constraints and resets.
  if (frame.goals.length && frame.goals.every((g) => ['quoted', 'denied', 'retracted'].includes(g.kind))) {
    delete frame.correction
    delete frame.continuation
    delete frame.factLines
  }
  const validated = semanticFrame.safeParse(frame)
  return validated.success ? validated.data : undefined
}

function withdrawn(frame: Frame, g: Frame['goals'][number]) {
  return frame.goals.some(
    (v) =>
      (v.kind === 'denied' || v.kind === 'retracted') &&
      v.problem === g.problem &&
      (!v.when || v.when === g.when) &&
      (!v.facets || terms(v.facets).every((term) => terms(g.facets ?? {}).includes(term))),
  )
}
export function intents(frame: Frame): Goal[] {
  const excluded = new Set(frame.exclude)
  const out: Goal[] = []
  const seen = new Map<string, Set<string>>()
  for (const g of frame.goals) {
    if (g.kind !== 'observed' || !g.when) continue
    const k = JSON.stringify([g.problem, terms(g.facets ?? {})])
    if (!seen.has(k)) seen.set(k, new Set())
    seen.get(k)!.add(g.when)
  }
  for (const g of frame.goals) {
    if (['denied', 'quoted', 'retracted'].includes(g.kind) || excluded.has(g.problem ?? 'open')) continue
    const { kind, when, ...target } = g
    const states = seen.get(JSON.stringify([g.problem, terms(g.facets ?? {})]))
    if (
      states &&
      [
        ['waitFails', 'onlyGroup'],
        ['passed', 'failed'],
        ['same', 'different'],
        ['match', 'mismatch'],
      ].some(([a, b]) => states.has(a) && states.has(b))
    )
      continue
    if (withdrawn(frame, g)) continue
    const actual = kind === 'observed' ? when : undefined
    if (kind !== 'observed' && target.facets?.direction) {
      target.facets = { ...target.facets }
      delete target.facets.direction
    }
    const r = requestGoal.safeParse({
      ...target,
      when: actual,
      conditional: kind === 'hypothesis',
      single: false,
      missing: [...new Set([...(frame.missing ?? []), ...(g.missing ?? [])])],
      exclude: [...new Set([...excluded, ...(g.exclude ?? [])])],
    })
    if (r.success && !out.some((x) => JSON.stringify(x) === JSON.stringify(r.data))) out.push(r.data)
  }
  return out.sort((a, b) => Number(!!b.when) - Number(!!a.when)).slice(0, 3)
}
