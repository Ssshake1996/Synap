import {
  conditions,
  actions,
  observations,
  stops,
  verifications,
  problems,
  type Method,
} from '../shared/method.js'
import { key, type Plan, type Step, type Action } from '../shared/plan.js'
import { patternTitle, treatments } from '../shared/learning.js'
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
  if (m.pattern) {
    const p = m.pattern
    return (
      '[' +
      key(s.item) +
      '] ' +
      (s.conditional ? '待核对，' : '') +
      patternTitle(p) +
      '。获准后同一对象固定初态，' +
      treatments[p.factor].join(' 与 ') +
      '，分别独立读回，重复对照。条件不齐或方向不稳即停，不推断根因。'
    )
  }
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
