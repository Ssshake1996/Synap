import { sha, type Problem, type RepairAction } from '../shared/method.js'
import { probe, reading, operation as parseOperation, type Reading } from './comparison.js'
import { symbols, type SymbolId } from '../shared/learning.js'
import { messageText, type Observation } from './observe.js'
import { layer } from './results.js'

// Local identifiers never cross the model boundary. The index starts over in each window.
type Operation = 'reference' | 'query' | 'mutation' | 'readback' | 'command' | 'test' | 'unknown'
export type Trace = {
  symbol?: SymbolId
  operation: Operation
  host: 'ok' | 'error' | 'unknown'
  process: 'absent' | 'zero' | 'nonzero' | 'conflict' | 'unknown'
  words: 'negative' | 'positive' | 'mixed' | 'none'
  target: 'passed' | 'failed' | 'skipped' | 'unverified'
  uncertain?: boolean
  family?: number
  subject?: number
}
export type Binding = {
  reading?: Reading
  probe?: ReturnType<typeof probe>
  family: string
  subject?: string
  object?: string
  started?: number
  domain?: Problem
  repair?: RepairAction
  failing?: string
  value?: string
  identified?: boolean
  sample?: string
  parameters?: string
  keys?: string
  fields?: string[]
}
export type Call = {
  symbol?: SymbolId
  seq: number
  action: string[]
  operation?: Operation
  binding?: Binding
  expected?: string
  object?: string
  scope?: string
  simpleTest?: boolean
  labelled?: boolean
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
// Only translate known keys on contracted tools. Values, selectors and namespaces stay byte-exact.
// Two spellings for the same field are ambiguous, even if their values currently agree.
const fieldNames: Record<string, string> = {
  对象编号: 'id',
  项目编号: 'projectId',
  工作区编号: 'workspaceId',
  租户编号: 'tenantId',
  环境: 'environment',
  主机编号: 'hostId',
  设备编号: 'deviceId',
  目标编号: 'targetId',
  资源编号: 'resourceId',
  任务编号: 'taskId',
  目标: 'target',
  路径: 'path',
  键: 'key',
  字段: 'field',
  预期值: 'expected',
  期望值: 'expected',
  实际值: 'actual',
  值: 'value',
  已应用: 'applied',
  错误: 'error',
  成功: 'success',
  状态: 'status',
  已截断: 'truncated',
  来自缓存: 'fromCache',
  已缓存: 'cached',
  已重放: 'replayed',
  采样编号: 'sampleId',
  采集编号: 'captureId',
  读取时间: 'readAt',
  操作: 'operation',
  动作: 'action',
  子命令: 'subcommand',
  方法: 'method',
}
function fields(
  original: Record<string, any> | undefined,
  translate: boolean,
): { value?: Record<string, any>; invalid?: boolean } {
  if (!translate) return { value: original }
  if (!original) return {}
  const value: Record<string, any> = Object.create(null)
  for (const [key, v] of Object.entries(original)) {
    const target = Object.hasOwn(fieldNames, key) ? fieldNames[key] : key
    if (Object.hasOwn(value, target)) return { invalid: true }
    if (
      key !== target &&
      ['success', 'truncated', 'fromCache', 'cached', 'replayed', 'applied'].includes(target) &&
      typeof v !== 'boolean'
    )
      return { invalid: true }
    value[target] = v
  }
  return { value }
}
const contractPattern =
  /^(.*?)(read|get|verify|check|lookup|write|set|update|reload|invalidate|rebind)_(state|cache|config|data)$/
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
  'tenantId',
  'environment',
  'hostId',
  'deviceId',
  'cwd',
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
    !keys.some(
      (k) =>
        ![
          'projectId',
          'workspaceId',
          'field',
          'tenantId',
          'environment',
          'hostId',
          'deviceId',
          'cwd',
        ].includes(k),
    ) ||
    keys.some((k) => !scalar(a[k]) || a[k] === '')
  )
    return
  return digest(keys.map((k) => [k, a[k]]))
}
const treatment =
  /^(单跑测试|单独运行测试|单独执行测试|整组测试|合跑测试|批量运行测试|等时等待后测试|空等同样时长后测试)(?:\s+|$)/
const testCommand =
  /^(?:(?:npm|pnpm|yarn)(?: run)? test|node(?:\.exe)? --test|(?:npx )?(?:tsx --test|vitest|jest|tsc)|pytest)(?=\s|$)/i
function category(name: string, args: Record<string, any>, cmd: string): Operation {
  if (/^(?:skill|help|documentation|load_skill)$/.test(name)) return 'reference'
  if (/^(?:test|run_tests?|test_runner|typecheck)$/.test(name)) return 'test'
  if (
    /(?:^|_)(shell|bash|pwsh|powershell|exec|run_command|command_execute|execute_command|terminal|exec_command)$/.test(
      name,
    )
  ) {
    return testCommand.test(cmd) && !/[;&|<>\r\n]/.test(cmd) ? 'test' : 'command'
  }
  if (
    /(?:^|_)(?:write|set|edit|create|patch|update|delete|remove|move|replace|add|post|reload|invalidate|rebind)(?:_|$)/.test(
      name,
    )
  )
    return 'mutation'
  if (/(?:^|_)(?:get|read|readback|verify|check|fetch|lookup)(?:_|$)/.test(name)) return 'readback'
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
  const rawName = typeof d.name === 'string' ? d.name.trim().toLowerCase().replace(/[.-]/g, '_') : ''
  const adapters = new Map([
    ['读取缓存', 'read_cache'],
    ['清除缓存', 'invalidate_cache'],
    ['写入缓存', 'write_cache'],
    ['读取配置', 'read_config'],
    ['重载配置', 'reload_config'],
  ])
  const name = adapters.get(rawName) ?? rawName
  const contract = contractPattern.exec(name)
  const rawArgs = object(d.arguments)
  const mapped = fields(rawArgs, !!contract)
  const args = mapped.value ?? {}
  const cmd =
    typeof args.command === 'string'
      ? args.command.trim()
      : typeof args.cmd === 'string'
        ? args.cmd.trim()
        : ''
  const symbol = parseOperation(name, args)
  const native = category(name, args, cmd)
  const formal =
    rawArgs?.protocol === 'synap.paired/1' && ['unknown', 'readback', 'query'].includes(native) && !symbol
      ? probe(rawArgs)
      : undefined
  const operation: Operation = formal
    ? 'readback'
    : symbol
      ? ['check', 'read'].includes(symbols[symbol][2])
        ? 'query'
        : 'mutation'
      : native
  const sub = [args.action, args.operation, args.subcommand, args.method].map((v) => (scalar(v) ? v : null))
  const family = digest([d.name, operation, sub])
  const binding: Binding = { family, started: seq }
  if (formal) binding.probe = formal
  // Bind changes to the same local namespace and object as the independent verifier.
  const ref = identity(args)
  if (ref && contract && !sub.some(Boolean)) {
    const [, ns, verb, domain] = contract
    binding.object = digest([ns, domain, ref])
    binding.domain = domain as Problem
    if (operation === 'mutation') {
      if (verb === 'reload' && domain === 'config') binding.repair = 'reloadConfig'
      else if (verb === 'invalidate' && domain === 'cache') binding.repair = 'invalidateEntry'
      else if (verb === 'rebind' && domain === 'state') binding.repair = 'renewBinding'
      else if (['write', 'set', 'update'].includes(verb) && scalar(args.value)) binding.repair = 'applyValue'
    }
  } else if (
    ref &&
    (operation === 'test' || name === 'apply_patch') &&
    typeof args.path === 'string' &&
    args.path
  ) {
    binding.object = digest(['tests', ref])
    binding.domain = 'tests'
    if (name === 'apply_patch') binding.repair = 'patchTarget'
  }
  if (operation === 'query' && ref) {
    binding.object = digest([family, ref])
    const names = Object.keys(args).sort()
    if (names.length <= 24 && names.every((n) => scalar(args[n]))) {
      binding.parameters = argumentKey(args)
      binding.keys = digest(names)
      binding.fields = names.map((n) => digest(args[n]))
    }
  }
  const call: Call = {
    seq,
    operation,
    symbol,
    binding,
    action: [],
    ...(!name || mapped.invalid || (rawArgs?.protocol === 'synap.paired/1' && !formal)
      ? { invalid: true }
      : {}),
  }
  if (binding.repair === 'applyValue') binding.value = digest(args.value)
  if (binding.object) call.object = ref
  if (operation === 'test' || operation === 'command') {
    const simpleTest = name === 'test'
    call.simpleTest = simpleTest
    const body =
      cmd || (simpleTest && typeof d.arguments === 'string' && !object(d.arguments) ? d.arguments : '')
    const labelled = simpleTest && !object(d.arguments) ? treatment.exec(body) : null
    if (labelled) call.labelled = true
    // A selector is opaque, including any incidental Chinese action names it contains.
    call.action = labelled
      ? [/单/.test(labelled[1]) ? 'single' : /等/.test(labelled[1]) ? 'wait' : 'group']
      : []
    if (operation === 'test' && !call.action.includes('assert')) call.action.push('assert')
    const selector =
      simpleTest && !object(d.arguments) ? body.slice(labelled?.[0].length ?? 0).trim() : undefined
    if (labelled && !selector) call.invalid = true
    call.scope = digest([family, argumentKey(args), selector])
  } else if (operation === 'query' || operation === 'readback') {
    call.action = ['inspect']
    if (operation === 'readback' && scalar(args.expected) && identity(args)) {
      call.object = identity(args)
      call.expected = digest(args.expected)
      const criterion = binding.domain
        ? Object.fromEntries(
            Object.entries(args).filter(([k]) => !['traceId', 'requestId', 'spanId'].includes(k)),
          )
        : args
      binding.subject = digest([family, call.object, call.expected, argumentKey(criterion)])
    }
  } else if (operation === 'mutation') call.action = ['change']
  return call
}
export function decodeResult(call: Call, d: any, source: number) {
  const message = d.message,
    raw = messageText(message),
    parsed = object(raw)
  const localise = !!call.binding?.domain && call.binding.domain !== 'tests'
  const result = fields(parsed, localise)
  const meta = fields(record(message?.details), localise)
  const body = result.value,
    details = meta.value
  const op = call.operation ?? 'unknown',
    flag = message?.isError
  const command = op === 'command' || op === 'test'
  const short = !!(
    body?.truncated ||
    body?.stdoutTruncated ||
    body?.stderrTruncated ||
    message?.truncated ||
    details?.truncated ||
    raw.length >= 32000
  )
  const reused = [body, details].some(
    (r) => r?.fromCache === true || r?.cached === true || r?.replayed === true,
  )
  const uncertain = !!(
    result.invalid ||
    meta.invalid ||
    d.error?.code ||
    call.invalid ||
    short ||
    !call.binding ||
    reused
  )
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
    ...(call.symbol ? { symbol: call.symbol } : {}),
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
  const sample =
    body?.captureId ??
    details?.captureId ??
    body?.sampleId ??
    details?.sampleId ??
    body?.readAt ??
    details?.readAt
  if (binding && scalar(sample)) binding.sample = digest(sample)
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
    const outcome = layer(text, error, exit, (names, failed) => {
      binding.failing = failed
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
    } else if (
      call.simpleTest &&
      (/^test (?:passed|failed)$/i.test(text.trim()) ||
        (call.labelled && /^测试(?:通过|失败)$/.test(text.trim())))
    ) {
      const pass = /passed|测试通过/i.test(text)
      if (
        (exit === undefined || pass === (exit === 0)) &&
        (!pass || !error) &&
        (!text.includes('测试') || (flag === !pass && exit !== undefined))
      ) {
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
    const sources = [details, body].filter((r): r is Record<string, any> => !!r)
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
      binding.identified = sources.some((r) => !!call.object && identity(r) === call.object)
      binding.value = call.expected
      trace.target = digest(values[0]) === call.expected ? 'passed' : 'failed'
      o.action = ['consistency', 'checkValue']
      o.topic = [binding.domain ?? 'state']
    }
  }
  o.result = [
    { passed: 'positive', failed: 'negative', skipped: 'skipped', unverified: 'unknown' }[trace.target],
  ]
  if (
    op === 'mutation' &&
    binding?.object &&
    binding.repair &&
    binding.domain &&
    call.object &&
    flag === false &&
    !error &&
    ['absent', 'zero'].includes(trace.process) &&
    body &&
    body.applied === true &&
    identity(body) === call.object &&
    !body.error &&
    body.ok !== false &&
    body.success !== false &&
    (!Object.hasOwn(body, 'status') || ['completed', 'ok', 'success'].includes(body.status)) &&
    !(
      binding.repair === 'applyValue' &&
      Object.hasOwn(body, 'value') &&
      digest(body.value) !== binding.value
    ) &&
    (!details || !ids.some((k) => Object.hasOwn(details, k)) || identity(details) === call.object) &&
    !details?.error &&
    details?.applied !== false &&
    details?.success !== false &&
    details?.ok !== false &&
    (!details || !Object.hasOwn(details, 'status') || ['completed', 'ok', 'success'].includes(details.status))
  ) {
    o.topic = [binding.domain]
    o.action = [binding.repair]
    o.result = ['applied']
  }
  if (binding?.probe && flag === false && !error && ['absent', 'zero'].includes(trace.process)) {
    const matched = reading(binding.probe, body, details)
    if (matched) {
      binding.subject = binding.probe.subject
      binding.reading = matched.reading
      binding.sample = matched.sample
    }
  }
  return { o, text, exit, error }
}
export const auditTopic: Problem = 'toolStatus'
