import { sha, type Problem } from '../shared/method.js'
import { actionsFor, messageText, type Observation } from './observe.js'
import { layer } from './results.js'

// Local identifiers never cross the model boundary. The index starts over in each window.
type Operation = 'reference' | 'query' | 'mutation' | 'readback' | 'command' | 'test' | 'unknown'
export type Trace = {
  operation: Operation
  host: 'ok' | 'error' | 'unknown'
  process: 'absent' | 'zero' | 'nonzero' | 'conflict' | 'unknown'
  words: 'negative' | 'positive' | 'mixed' | 'none'
  target: 'passed' | 'failed' | 'skipped' | 'unverified'
  uncertain?: boolean
  family?: number
  subject?: number
}
export type Binding = { family: string; subject?: string }
export type Call = {
  seq: number
  action: string[]
  operation?: Operation
  binding?: Binding
  expected?: string
  object?: string
  scope?: string
  simpleTest?: boolean
  invalid?: boolean
}
const record = (v: any): Record<string, any> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
function object(v: any) {
  if (typeof v !== 'string') return record(v)
  if (v.length > 65536 || !v.trimStart().startsWith('{')) return
  try {
    return record(JSON.parse(v))
  } catch {
    return
  }
}
const scalar = (v: any) => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v)
const digest = (v: unknown) => sha(JSON.stringify(v))
const argumentKey = (args: Record<string, unknown>) =>
  digest(
    Object.keys(args)
      .sort()
      .map((k) => [k, args[k]]),
  )
const ids = [
  'projectId',
  'workspaceId',
  'taskId',
  'resourceId',
  'targetId',
  'id',
  'target',
  'path',
  'key',
  'field',
  'subject',
]
function identity(a: Record<string, any>) {
  const keys = ids.filter((k) => Object.hasOwn(a, k))
  if (
    !keys.some((k) => !['projectId', 'workspaceId', 'field'].includes(k)) ||
    keys.some((k) => !scalar(a[k]) || a[k] === '')
  )
    return
  return digest(keys.map((k) => [k, a[k]]))
}
const testCommand =
  /^(?:(?:npm|pnpm|yarn)(?: run)? test|node(?:\.exe)? --test|(?:npx )?(?:tsx --test|vitest|jest|tsc)|pytest)(?=\s|$)/i
function category(name: string, args: Record<string, any>, cmd: string): Operation {
  if (/^(?:skill|help|documentation|load_skill)$/.test(name)) return 'reference'
  if (/^(?:test|run_tests?|test_runner|typecheck)$/.test(name)) return 'test'
  if (
    /(?:^|_)(shell|bash|powershell|exec|run_command|command_execute|execute_command|terminal|exec_command)$/.test(
      name,
    )
  ) {
    return testCommand.test(cmd) && !/[;&|<>\r\n]/.test(cmd) ? 'test' : 'command'
  }
  if (/(?:^|_)(?:write|set|edit|create|patch|update|delete|remove|move|replace|add|post)(?:_|$)/.test(name))
    return 'mutation'
  if (/(?:^|_)(?:get|read|readback|verify|check|fetch)(?:_|$)/.test(name)) return 'readback'
  if (
    /(?:^|_)(?:list|query|search|find|show|inspect|projects|tasks|context|progress|account)(?:_|$)/.test(
      name,
    ) ||
    Object.hasOwn(args, 'page')
  )
    return 'query'
  return 'unknown'
}
export function startCall(seq: number, d: any): Call {
  const name = typeof d.name === 'string' ? d.name.trim().toLowerCase().replace(/[.-]/g, '_') : ''
  const args = object(d.arguments) ?? {}
  const cmd =
    typeof args.command === 'string'
      ? args.command.trim()
      : typeof args.cmd === 'string'
        ? args.cmd.trim()
        : ''
  const operation = category(name, args, cmd)
  const sub = [args.action, args.operation, args.subcommand, args.method].map((v) => (scalar(v) ? v : null))
  const family = digest([d.name, operation, sub])
  const binding: Binding = { family }
  const call: Call = { seq, operation, binding, action: [], ...(!name ? { invalid: true } : {}) }
  if (operation === 'test' || operation === 'command') {
    const simpleTest = name === 'test'
    call.simpleTest = simpleTest
    const body =
      cmd || (simpleTest && typeof d.arguments === 'string' && !object(d.arguments) ? d.arguments : '')
    call.action = actionsFor(body.slice(0, 8192))
    if (operation === 'test' && !call.action.includes('assert')) call.action.push('assert')
    // An unlabelled free-text test is comparable only if its non-treatment arguments match.
    const selector =
      simpleTest && !object(d.arguments)
        ? body.replace(/^(?:单跑测试|整组测试|等时等待后测试)(?:\s+|$)/, '').trim()
        : undefined
    call.scope = digest([family, argumentKey(args), selector])
  } else if (operation === 'query' || operation === 'readback') {
    call.action = ['inspect']
    if (operation === 'readback' && scalar(args.expected) && identity(args)) {
      call.object = identity(args)
      call.expected = digest(args.expected)
      binding.subject = digest([family, call.object, call.expected, argumentKey(args)])
    }
  } else if (operation === 'mutation') call.action = ['change']
  return call
}
export function decodeResult(call: Call, d: any, source: number) {
  const message = d.message,
    raw = messageText(message),
    body = object(raw)
  const op = call.operation ?? 'unknown',
    flag = message?.isError
  const command = op === 'command' || op === 'test'
  const short = !!(
    body?.truncated ||
    body?.stdoutTruncated ||
    body?.stderrTruncated ||
    message?.truncated ||
    message?.details?.truncated ||
    raw.length >= 32000
  )
  const uncertain = !!(d.error?.code || call.invalid || short || !call.binding)
  const nested = command && body
  const codes = [
    d.exitCode,
    message?.exitCode,
    message?.details?.exitCode,
    ...(nested ? [nested.exitCode] : []),
  ].filter((x) => x !== undefined)
  const running =
    nested &&
    (!['completed', 'finished'].includes(nested.status) ||
      typeof nested.stdout !== 'string' ||
      typeof nested.stderr !== 'string' ||
      !Number.isSafeInteger(nested.exitCode))
  const invalid = codes.some((n) => !Number.isSafeInteger(n) || n < 0) || running
  const negative = /失败|错误|超时|异常|不一致|仍然报错|\b(?:error|failed)\b/i.test(raw)
  const positive = /通过|成功|\b(?:success|passed)\b/i.test(raw)
  const trace: Trace = {
    operation: op,
    host: flag === true ? 'error' : flag === false ? 'ok' : 'unknown',
    process: invalid
      ? 'unknown'
      : !codes.length
        ? 'absent'
        : new Set(codes).size > 1 || (flag === true && codes[0] === 0)
          ? 'conflict'
          : codes[0] === 0
            ? 'zero'
            : 'nonzero',
    words: negative ? (positive ? 'mixed' : 'negative') : positive ? 'positive' : 'none',
    target: 'unverified',
    ...(uncertain ? { uncertain: true } : {}),
  }
  const binding = call.binding && { ...call.binding }
  const o: Observation = {
    role: 'tool',
    source,
    action: call.action,
    topic: [],
    result: ['unknown'],
    trace,
    binding,
  }
  const error =
    uncertain || ['unknown', 'conflict'].includes(trace.process)
      ? 'unknown'
      : flag === true
        ? 'failure'
        : undefined
  const text = nested ? [nested.stdout, nested.stderr].filter((x) => typeof x === 'string').join('\n') : raw
  const exit = codes[0]
  if (op === 'test' && error !== 'unknown' && binding) {
    const outcome = layer(text, error, exit, (names) => {
      binding.subject = digest([call.scope, names])
    })
    if (outcome) {
      o.outcome = outcome
      o.topic = [outcome.family === 'typecheck' ? 'build' : 'tests']
      o.action = [
        ...new Set([
          ...call.action,
          ...(outcome.family === 'typecheck'
            ? ['parseDiagnostic']
            : ['inspectSuite', ...(outcome.targets ? ['locateCase'] : [])]),
        ]),
      ]
      if (outcome.state === 'skipped') trace.target = 'skipped'
      if (outcome.state === 'failed' || outcome.state === 'passed') trace.target = outcome.state
    } else if (call.simpleTest && /^test (?:passed|failed)$/i.test(text.trim())) {
      const pass = /passed/i.test(text)
      if ((exit === undefined || pass === (exit === 0)) && (!pass || !error)) {
        if (call.scope) binding.subject = digest([call.scope, 'structured-test'])
        trace.target = pass ? 'passed' : 'failed'
        o.topic = [
          call.action.some((k) => ['group', 'single', 'reverse', 'wait'].includes(k)) ? 'order' : 'tests',
        ]
      }
    }
  }
  if (
    op === 'readback' &&
    call.expected &&
    binding?.subject &&
    flag === false &&
    !error &&
    !['nonzero', 'conflict'].includes(trace.process)
  ) {
    const sources = [record(message.details), body].filter((r): r is Record<string, any> => !!r)
    const values = sources.flatMap((r) =>
      ['actual', 'value'].filter((k) => Object.hasOwn(r, k)).map((k) => r[k]),
    )
    const consistent =
      (!raw.trim().startsWith('{') || !!body) &&
      sources.every(
        (r) =>
          !r.error &&
          r.ok !== false &&
          r.success !== false &&
          (!Object.hasOwn(r, 'status') || ['ok', 'completed', 'success'].includes(r.status)) &&
          (!ids.some((k) => Object.hasOwn(r, k)) || identity(r) === call.object),
      )
    if (consistent && values.length && values.every(scalar) && new Set(values.map(digest)).size === 1) {
      trace.target = digest(values[0]) === call.expected ? 'passed' : 'failed'
      o.action = ['consistency', 'checkValue']
      o.topic = ['state']
    }
  }
  o.result = [
    { passed: 'positive', failed: 'negative', skipped: 'skipped', unverified: 'unknown' }[trace.target],
  ]
  return { o, text, exit, error }
}
export const auditTopic: Problem = 'toolStatus'
