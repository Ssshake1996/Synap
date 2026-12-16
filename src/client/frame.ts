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
export const frameInstruction = `输入 items 为语义记录数组。每条只有 role 和 keys。只用参数中的枚举，不要补充原话未提及的条件或操作。可空数组。按意图分别列出。示例，单跑绿合跑红，等时也红，问超时和缓存，给 {"items":[{"role":"observed","keys":["order","waitFails"]},{"role":"question","keys":["slow"]},{"role":"hypothesis","keys":["cache"]}]}。提问中的实测事实仍为 observed，假设或未执行不能算实测。引述、否定、撤回的实验不提取。仅前序失败且等待通过用 onlyGroup。顺序不可控另加 {"role":"missing","keys":["serial"]}，排除缓存另加 exclude 与 cache。继续调查且新观察超时用 continue 与 timeout。明确纠正旧方法用 correction 与主题，换题用 reset，安全本机事实用 fact 与原消息行号字符串。命令只选提及的操作符，pgPending 读取 pg_settings.pending_restart，pgShow 是 SHOW，pgReload 是 pg_reload_conf，nginxCheck 检查 -t，nginxReload 重载 -s reload，unitStatus 读状态，unitRestart 重启。事件迟到或乱序使用 arrival，全量快照 snapshot，增量 delta，可见版本 revision，降低 lower，升高 higher。跨日边界 boundary，业务日 date，重放 repetitions，副作用次数 count。新机制按变量、测量、范围各取一个键组合成一条。范围可选 snapshot 全量、delta 增量、transaction 事务、record 记录、session 会话、process 进程。优先参考当前目录的键组合，缺少范围时不猜。不能将检查要求当成已知事实。例如 {"role":"observed","keys":["arrival","revision","snapshot","lower"]}。`
// The model-facing grammar has one required list. A provider may force every optional
// property of a large JSON schema to be filled, fabricating observations and vetoes.
const atom = z.enum([
  ...new Set([
    ...problem.options,
    ...branch.options,
    ...Object.keys(conditions),
    ...Object.keys(factors).filter((x) => !['session', 'concurrency'].includes(x)),
    'sessionChange',
    'concurrencyChange',
    ...Object.keys(scopes),
    ...Object.keys(measures),
    ...Object.keys(directions),
    ...Object.keys(symbols),
    ...Array.from({ length: 32 }, (_, i) => String(i + 1)),
  ]),
])
const entryRole = z.enum([
  ...assertion.options,
  'missing',
  'exclude',
  'fact',
  'reset',
  'continue',
  'correction',
])
const entry = z.strictObject({ role: entryRole, keys: z.array(atom).max(8) })
export const toolArgs = z.strictObject({ items: z.array(entry).max(12) })
const envelope = z.strictObject({
  items: z.array(z.strictObject({ role: entryRole, keys: z.array(z.string().max(40)).max(8) })).max(12),
})
export function decodeFrame(raw: unknown): Frame | undefined {
  const checked = envelope.safeParse(raw)
  if (!checked.success) return
  const frame: Frame = { goals: [] }
  let rejected = false
  for (const item of checked.data.items) {
    const { role: kind, keys: parts } = item
    if (!entry.safeParse(item).success) {
      if (kind !== 'question' && kind !== 'hypothesis') return
      rejected = true
      continue
    }
    const k = parts[0]
    if (kind === 'reset' && (!parts.length || (parts.length === 1 && k === 'reset'))) {
      frame.reset = true
      continue
    }
    if (kind === 'missing' && parts.length) {
      ;(frame.missing ??= []).push(...(parts as (keyof typeof conditions)[]))
      continue
    }
    if (kind === 'exclude' && parts.length) {
      ;(frame.exclude ??= []).push(...(parts as z.infer<typeof problem>[]))
      continue
    }
    if (parts.length === 1) {
      if (kind === 'correction' && !frame.correction) {
        frame.correction = k as z.infer<typeof problem>
        continue
      }
      if (kind === 'fact' && String(Number(k)) === k) {
        ;(frame.factLines ??= []).push(Number(k))
        continue
      }
      if (kind === 'continue' && !frame.continuation) {
        frame.continuation = { kind: 'observed', when: k as z.infer<typeof branch> }
        continue
      }
    }
    if (['denied', 'retracted', 'quoted'].includes(kind)) continue
    if (!parts.length || !assertion.safeParse(kind).success) return
    const g: Record<string, unknown> = { kind }
    const requested = new Set<keyof typeof actions>()
    const facets: Record<string, string> = {}
    for (const tok of parts) {
      if (Object.hasOwn(conditions, tok)) {
        // A requested capability is a retrieval hint. Never mark a precondition as met.
        const capability: Partial<Record<keyof typeof conditions, keyof typeof actions>> = {
          compare: 'compare',
          observe: 'inspect',
          isolate: 'reset',
          clock: 'timing',
          serial: 'serial',
          counter: 'duplicate',
          identity: 'binding',
          fixture: 'fixinput',
          diagnostics: 'parseDiagnostic',
        }
        const action = capability[tok as keyof typeof conditions]
        if (action) requested.add(action)
        continue
      }
      if (problem.safeParse(tok).success && !g.problem) {
        g.problem = tok
        continue
      }
      if (branch.safeParse(tok).success && !g.when && tok !== 'different') {
        g.when = tok
        continue
      }
      const variable = ['sessionChange', 'concurrencyChange'].includes(tok) ? tok.slice(0, -6) : tok
      const entry = Object.entries({
        scope: scopes,
        factor: factors,
        measure: measures,
        direction: directions,
        operation: symbols,
      }).find(([field, table]) => Object.hasOwn(table, field === 'factor' ? variable : tok))
      if (!entry || facets[entry[0]]) return
      facets[entry[0]] = entry[0] === 'factor' ? variable : tok
    }
    if (Object.keys(facets).length) g.facets = facets
    if (requested.size && (g.facets || g.problem)) g.actions = [...requested]
    if (!g.facets && !g.problem) {
      if (kind === 'question' || kind === 'hypothesis') {
        rejected = true
        continue
      }
      return
    }
    frame.goals.push(g as Frame['goals'][number])
  }
  if (rejected && !frame.goals.length) return
  const result = semanticFrame.safeParse(frame)
  return result.success ? result.data : undefined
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
    const actual = kind === 'observed' ? when : undefined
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
