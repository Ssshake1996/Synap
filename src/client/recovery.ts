import { z } from 'zod'
import {
  fp,
  methodSchema,
  recovery,
  recoveryMethod,
  repairAction,
  actions,
  type Problem,
  type Method,
  type RepairAction,
} from '../shared/method.js'
import type { Observation, Input } from './observe.js'

const diagnosis = (o: Observation) =>
  o.trace?.operation === 'test'
    ? o.outcome?.family === 'tests' && !!o.outcome.targets && ['zero', 'nonzero'].includes(o.trace.process)
    : o.trace?.operation === 'readback' && o.action.includes('checkValue') && !!o.binding?.identified
const passed = (o: Observation) => o.trace?.target === 'passed'
const failed = (o: Observation) => o.trace?.target === 'failed'
const applied = (o: Observation) => o.result.includes('applied') && !!o.binding?.repair
export const caseKey = (o: Observation) => '@repair:' + o.binding?.domain + ':' + o.binding?.subject
export const realTopic = (key: string) =>
  (key.startsWith('@comparison:') || key.startsWith('@diagnosis:') || key.startsWith('@repair:')
    ? key.split(':')[1]
    : key) as Problem

// Local only. A new failure cancels a pending recipe. A repeated failure on the same
// acceptance test can quarantine it, but cannot delete a team method.
export function recoveries(history: Observation[], fresh: number) {
  const selected = new Map<string, Observation>()
  for (const o of history)
    if (
      o.source >= fresh &&
      o.binding?.object &&
      o.binding.subject &&
      diagnosis(o) &&
      (passed(o) || failed(o))
    )
      selected.set(caseKey(o), o)
  const windows = new Map<string, Observation[]>(),
    conflicts = new Map<string, number>(),
    handled = new Set<number>()
  for (const [key, last] of selected) {
    const { subject, object } = last.binding!
    const relevant = history.filter(
      (o) =>
        o.binding?.object === object ||
        (!o.binding?.object && ['mutation', 'command', 'unknown'].includes(o.trace?.operation ?? '')),
    )
    if (!relevant.some((o) => o.trace?.operation === 'mutation')) continue
    for (const o of relevant) if (o.binding?.subject === subject) handled.add(o.source)
    if (relevant.at(-1) !== last) continue
    const previous = relevant.at(-2)
    if (failed(last)) {
      conflicts.set(
        key,
        previous &&
          previous.binding?.subject === subject &&
          failed(previous) &&
          previous.binding?.failing === last.binding?.failing &&
          previous.source < last.binding!.started!
          ? 2
          : 1,
      )
      continue
    }
    if (relevant.length < 4 || !previous || !passed(previous)) continue
    if (previous.binding?.sample && previous.binding.sample === last.binding?.sample) continue
    let chain = relevant.slice(-4)
    if (!failed(chain[0]) || !applied(chain[1])) continue
    if (relevant.length >= 6 && failed(relevant.at(-6)!) && applied(relevant.at(-5)!)) {
      chain = relevant.slice(-6)
      if (
        chain[1].binding?.repair === chain[3].binding?.repair ||
        chain[0].binding?.failing !== chain[2].binding?.failing
      )
        continue
    }
    const first = chain[0].binding!.started
    if (
      !first ||
      history.some(
        (o) =>
          o.source >= first &&
          o.source <= last.source &&
          o.trace?.operation === 'mutation' &&
          !chain.includes(o),
      )
    )
      continue
    if (
      chain.some(
        (o, i) =>
          !o.binding?.started ||
          o.binding.object !== object ||
          o.trace?.uncertain ||
          (o.binding.repair === 'applyValue' && o.binding.value !== last.binding?.value) ||
          (i && o.binding.started <= chain[i - 1].source) ||
          (!applied(o) && (!diagnosis(o) || o.binding.subject !== subject)),
      )
    )
      continue
    // A local object match grants the mutation only a window-local subject ordinal.
    windows.set(
      key,
      chain.map((o) => ({ ...o, binding: { ...o.binding!, subject } })),
    )
  }
  return { windows, conflicts, handled }
}

export const repairInstruction =
  `从同一目标的受控工具轨迹中提炼可复验的修正方法。每项是配对过的独立调用。相同 subject 表示同一对象，读回判据或测试清单已在本地比对。positive、negative 表示验收结果。applied 只表示已执行变更，不能证明修复。要求先失败，单项修正后连续两次独立通过。若先尝试其他动作后验收仍失败，须保留该反例。四项轨迹的 ineffective 必须为 null。六项轨迹依次为失败、第一次操作、仍失败、第二次操作、通过、通过，前一次操作填 ineffective，后一次填 correction。只使用英文键和 JSON 双引号。不能断言唯一原因、最优性或自动授权。只输出 JSON，证据不足返回 {"op":"none","evidence":[],"recovery":null}。否则 op 为 propose 或已有方法时 revise，evidence 为所有相关调用的数组下标，从0起按时间顺序。recovery 为 {"ineffective":此前尝试后仍失败的动作键或null,"correction":复验前执行的修正动作键}。动作只能选取 applied 行的 action 中的键。模型不得填写对象名、自由文本或额外字段。` +
  JSON.stringify(Object.fromEntries(repairAction.options.map((k) => [k, actions[k]])))
const answer = z.strictObject({
  op: z.enum(['none', 'propose', 'revise']),
  evidence: z.array(z.int().nonnegative()).max(6),
  recovery: recovery.nullable(),
})
export function repairAnswer(input: Input, raw: unknown) {
  const a = answer.parse(raw)
  if ((a.op === 'none') !== !a.recovery) throw Error('invalid recovery')
  return {
    op: a.op,
    evidence: a.evidence,
    method: a.recovery ? recoveryMethod(input.topic, a.recovery) : null,
  }
}
export function verifyRecovery(input: Input, m: Method, refs: number[]) {
  const rows = input.evidence
  if (
    !m.recovery ||
    m.problem !== input.topic ||
    ![4, 6].includes(rows.length) ||
    refs.length !== rows.length ||
    refs.some((k, i) => k !== i) ||
    input.newFrom >= rows.length
  )
    throw Error('incomplete recovery')
  const first = rows[0].trace
  if (!first?.subject || !first.family) throw Error('no target')
  const fixes: RepairAction[] = []
  for (const [i, o] of rows.entries()) {
    const t = o.trace
    if (
      !t ||
      t.uncertain ||
      t.subject !== first.subject ||
      o.role !== 'tool' ||
      !o.topic.includes(input.topic)
    )
      throw Error('scope changed')
    if (i % 2 === 1 && i < rows.length - 2) {
      if (
        t.operation !== 'mutation' ||
        t.host !== 'ok' ||
        !o.result.includes('applied') ||
        o.action.length !== 1
      )
        throw Error('missing operation')
      fixes.push(repairAction.parse(o.action[0]))
    } else {
      const ok = i >= rows.length - 2
      if (
        (input.topic === 'tests'
          ? !o.outcome?.targets || o.outcome.family !== 'tests' || t.process !== (ok ? 'zero' : 'nonzero')
          : t.host !== 'ok') ||
        t.family !== first.family ||
        t.operation !== (input.topic === 'tests' ? 'test' : 'readback') ||
        t.target !== (ok ? 'passed' : 'failed') ||
        !o.result.includes(ok ? 'positive' : 'negative')
      )
        throw Error('missing check')
    }
  }
  const expected = methodSchema.parse(
    recoveryMethod(input.topic, {
      ineffective: fixes.length === 2 ? fixes[0] : null,
      correction: fixes.at(-1)!,
    }),
  )
  if (fp(expected) !== fp(m)) throw Error('unobserved recovery')
}
