import { procedureShape, type ProcedureShape, type Effect } from '../shared/workflow.js'
import { messageText, secret, type Event } from './observe.js'
import { decodeResult, startCall } from './tools.js'

// Raw values exist only while inspecting a bounded set of local turns. A
// matching field is a comparison opportunity, not proof of object identity.
type Slots = Map<string, string>
type Step = {
  turn: number
  template: string
  op: Effect
  inputs: string[]
  outputs: string[]
  status: 'returned' | 'failed' | 'unknown' | 'opaque'
  displayed?: boolean
}
type Link = {
  from: number
  to: number
  source: string
  target: string
  kind: ProcedureShape['links'][number]['kind']
  result: 'same' | 'different' | 'unknown'
}
export type Workflow = {
  steps: Step[]
  links: Link[]
  partial: boolean
  trigger?: string
  checks: string[]
  stop: string[]
}
type Observation = { step: Step; inputs: Slots; outputs: Slots }
type Group = { events: Event[]; end: number }
const name = (k: string) =>
  k
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase()
const label = (s: string) =>
  /^[\p{L}][\p{L}_-]{0,30}$/u.test(s) &&
  !secret(s) &&
  !/(?:passphrase|cookie|access_key|credential|private_key)/i.test(s)
const parse = (s: unknown) => {
  if (typeof s !== 'string') return s
  if (s.length > 32000) return
  try {
    return JSON.parse(s)
  } catch {
    return
  }
}
function fields(raw: any): Slots {
  const out: Slots = new Map(),
    duplicates = new Set<string>()
  if (!raw || typeof raw !== 'object') return out
  for (const [k, v] of Object.entries(raw).slice(0, 32)) {
    if (!label(k) || !['string', 'number'].includes(typeof v) || String(v).length > 160 || v === '') continue
    const key = name(k)
    if (out.has(key)) {
      duplicates.add(key)
      continue
    }
    if (out.size < 12) out.set(key, String(v))
  }
  for (const key of duplicates) out.delete(key)
  return out
}
function effectOf(words: string[], op: string): Effect {
  const has = (...keys: string[]) => keys.some((k) => words.includes(k))
  if (op === 'test') return 'test'
  if (has('delete', 'remove', 'drop', 'destroy')) return 'remove'
  if (has('create', 'add', 'new', 'build', 'produce', 'allocate')) return 'create'
  if (
    has(
      'set',
      'submit',
      'update',
      'apply',
      'deploy',
      'publish',
      'reload',
      'refresh',
      'rescan',
      'write',
      'change',
      'patch',
      'send',
    ) ||
    op === 'mutation'
  )
    return 'change'
  if (
    has(
      'get',
      'read',
      'show',
      'inspect',
      'describe',
      'check',
      'list',
      'verify',
      'query',
      'fetch',
      'status',
    ) ||
    op === 'query' ||
    op === 'readback'
  )
    return 'read'
  return 'run'
}
function syntax(cmd: string) {
  const opaque = { template: '{…}', inputs: new Map() as Slots, op: 'batch' as const }
  if (cmd.length > 1600 || /[;&|<>\r\n`$\\'"(){}]/.test(cmd) || secret(cmd)) return opaque
  const parts = cmd.trim().split(/\s+/)
  if (!label(parts[0])) return opaque
  const n = parts.findIndex((w) => w.startsWith('-'))
  const prefix = parts.slice(0, n < 0 ? undefined : n)
  // No interpolation of positional arguments. Retain a subcommand phrase
  // only up to a recognized verb before an option list.
  const verb = prefix.slice(1, 4).findIndex((s) => effectOf([s.toLowerCase()], '') !== 'run')
  const head = prefix.slice(0, verb < 0 ? (n === 2 && label(prefix[1]) ? 2 : 1) : verb + 2)
  if (!head.every(label)) return opaque
  const op = effectOf(
    head.slice(1).map((s) => s.toLowerCase()),
    '',
  )
  const slots: Slots = new Map(),
    template = [...head]
  for (let i = head.length; i < parts.length; i++) {
    const m = parts[i].match(/^--?([\p{L}_-]+)(?:=(.*))?$/u)
    if (!m) {
      template.push('{…}')
      continue
    }
    const k = name(m[1])
    if (!label(k) || slots.has(k) || slots.size >= 12) return opaque
    const v = m[2] ?? (parts[i + 1] && !parts[i + 1].startsWith('-') ? parts[++i] : undefined)
    if (v === undefined) {
      template.push(m[0])
      continue
    }
    if (!v || v.length > 160) return opaque
    slots.set(k, v)
    template.push(m[0].split('=')[0] + (m[2] === undefined ? ' ' : '=') + '{' + k + '}')
  }
  return { op, template: template.join(' '), inputs: slots }
}
function decode(a: Event, b: Event, turn: number): Observation | undefined {
  const data = a.data
  if (!data?.name || typeof data.name !== 'string' || /synap|knowledge_/i.test(data.name)) return
  const args = parse(data.arguments)
  if (!args || typeof args !== 'object' || Array.isArray(args)) return
  const { o } = decodeResult(startCall(a.seq, data), b.data, b.seq)
  const t = o.trace
  if (!t || t.operation === 'reference') return
  const command = t.operation === 'command' || t.operation === 'test'
  const cli = command ? syntax(String(args.command ?? args.cmd ?? '')) : undefined
  const inputs = cli?.inputs ?? fields(args)
  const tool = label(data.name) ? data.name : '{…}'
  const template = cli?.template ?? tool + '(' + [...inputs.keys()].map((k) => '{' + k + '}').join(', ') + ')'
  const op = t.operation === 'test' ? 'test' : (cli?.op ?? effectOf(name(tool).split('_'), t.operation))
  const text = messageText(b.data.message)
  const wrapper = parse(text)
  // The DSH foreground renderers omit an exit marker on clean completion.
  // Preserve a single complete JSON display as a field observation only.
  // This does not manufacture an exit code, success or an identity.
  const displayed =
    command &&
    ['bash', 'pwsh'].includes(data.name) &&
    !!wrapper &&
    typeof wrapper === 'object' &&
    !(
      'stdout' in wrapper ||
      'stderr' in wrapper ||
      'exitCode' in wrapper ||
      'exitCode' in b.data ||
      b.data.error ||
      b.data.message?.truncated ||
      b.data.message?.details?.truncated ||
      b.data.message?.exitCode != null ||
      b.data.message?.details?.exitCode != null ||
      text.length >= 32000
    )
  let raw = command && !displayed ? parse(wrapper?.stdout) : wrapper
  const failed =
    t.host === 'error' ||
    t.process === 'nonzero' ||
    t.target === 'failed' ||
    raw?.ok === false ||
    raw?.success === false ||
    !!raw?.error
  const uncertain =
    t.host !== 'ok' ||
    t.uncertain ||
    b.data.message?.truncated ||
    b.data.message?.details?.truncated ||
    wrapper?.truncated ||
    wrapper?.cached ||
    wrapper?.replayed ||
    t.process === 'conflict' ||
    (!displayed && (t.process === 'unknown' || (command && t.process !== 'zero'))) ||
    raw?.truncated ||
    raw?.cached ||
    raw?.fromCache ||
    raw?.replayed ||
    raw?.hasMore ||
    raw?.nextToken
  const rows = [raw?.rows, raw?.items, raw?.records, raw].find(Array.isArray)
  const ambiguous = rows && rows.length !== 1
  if (rows) raw = rows[0]
  const opaque = op === 'batch' || template.includes('{…}')
  const status = failed ? 'failed' : opaque ? 'opaque' : uncertain || ambiguous ? 'unknown' : 'returned'
  const outputs = status === 'returned' ? fields(raw) : new Map<string, string>()
  return {
    inputs,
    outputs,
    step: {
      template,
      turn,
      op,
      status,
      ...(displayed ? { displayed: true } : {}),
      inputs: [...inputs.keys()],
      outputs: [...outputs.keys()],
    },
  }
}
function observations(group: Group, turn: number) {
  const pending = new Map<string, Event>(),
    seen = new Set<string>(),
    done = new Set<string>()
  const records: (Observation & { at: number })[] = []
  let partial = false
  for (const e of group.events) {
    if (e.type !== 'tool/call' && e.type !== 'tool/result') continue
    const d = e.data,
      call = e.type === 'tool/call',
      id = call ? d?.callId : d?.message?.toolCallId
    if (
      !id ||
      typeof id !== 'string' ||
      !Number.isInteger(d.turn) ||
      !Number.isInteger(d.step) ||
      e.surfaceOp?.op === 'replace'
    )
      return
    const key = JSON.stringify([d.turn, d.step, id])
    if (call) {
      if (seen.has(key)) return
      if (pending.size) partial = true
      pending.set(key, e)
      seen.add(key)
    } else {
      const a = pending.get(key)
      if (!a || done.has(key) || e.seq <= a.seq) return
      const record = decode(a, e, turn)
      if (record) records.push({ ...record, at: a.seq })
      pending.delete(key)
      done.add(key)
    }
  }
  if (pending.size || !records.length || records.length > 24) return
  return { records: records.sort((a, b) => a.at - b.at), partial }
}
const comparable = (k: string) =>
  ![
    'status',
    'success',
    'code',
    'message',
    'time',
    'count',
    'size',
    'quota',
    'ok',
    'exit_code',
    'duration',
    'state',
    'error',
    'version',
    'name',
    'type',
    'value',
  ].includes(k)
function bind(list: Observation[], partial: boolean) {
  const links: Link[] = []
  for (let i = 1; i < list.length; i++) {
    const item = list[i]
    for (const side of ['inputs', 'outputs'] as const) {
      for (const [key, value] of item[side]) {
        if (!comparable(key)) continue
        const before = links.length
        for (const source of ['outputs', 'inputs'] as const) {
          const previous = list
            .slice(0, i)
            .flatMap((r, j) => (r[source].has(key) ? [{ j, value: r[source].get(key)! }] : []))
          if (!previous.length) continue
          const p = previous[0]
          const ambiguous =
            partial ||
            new Set(previous.map((r) => r.value)).size > 1 ||
            previous.some((r) => list[r.j].step.status !== 'returned')
          const same = p.value === value
          const kind =
            side === 'inputs'
              ? source === 'outputs'
                ? 'feed'
                : 'repeat'
              : source === 'outputs'
                ? 'compare'
                : 'echo'
          if (kind === 'repeat' && !same) {
            // A changed target requires rebinding even if two environments
            // happen to reuse a scalar. Never infer a conflict from that alone.
            links.push({ from: p.j + 1, to: i + 1, source: key, target: key, kind, result: 'unknown' })
            break
          }
          links.push({
            from: p.j + 1,
            to: i + 1,
            source: key,
            target: key,
            kind,
            result: ambiguous ? 'unknown' : same ? 'same' : 'different',
          })
          break
        }
        if (side === 'inputs' && before === links.length && value.length >= 4) {
          const possible = list
            .slice(0, i)
            .flatMap((r, j) =>
              [...r.outputs]
                .filter(([k, v]) => comparable(k) && v === value && k !== key)
                .map(([k]) => ({ k, j })),
            )
          if (possible.length === 1)
            links.push({
              from: possible[0].j + 1,
              to: i + 1,
              source: possible[0].k,
              target: key,
              kind: 'feed',
              result: 'unknown',
            })
        }
      }
    }
  }
  return links
}
export function workflow(groups: Group[]) {
  const segments = groups.map((g, i) => observations(g, i))
  const last = segments.at(-1)
  if (!last) return
  let { records, partial } = last
  let first = groups.length - 1
  for (let i = first - 1; i >= 0; i--) {
    const prev = segments[i]
    if (
      !prev ||
      prev.partial ||
      partial ||
      prev.records.length + records.length > 24 ||
      prev.records.some((r) => r.step.status !== 'returned')
    )
      break
    const combined = [...prev.records, ...records]
    records = combined
    first = i
  }
  // A later read can refer to an output from two turns back. Only keep
  // consecutive turns in the connected component of the current task.
  while (first < groups.length - 1) {
    const connected = new Set([groups.length - 1])
    const edges = bind(records, partial)
    for (let pass = 0; pass < groups.length; pass++)
      for (const e of edges) {
        if (e.kind === 'repeat' || e.result !== 'same') continue
        const a = records[e.from - 1].step.turn,
          b = records[e.to - 1].step.turn
        if (connected.has(a) || connected.has(b)) {
          connected.add(a)
          connected.add(b)
        }
      }
    let cut = groups.length - 1
    while (cut > first && connected.has(cut - 1)) cut--
    if (cut === first) break
    first = cut
    records = records.filter((r) => r.step.turn >= first)
  }
  if (records.length < 2 && records[0].step.op !== 'batch') return
  const links = bind(records, partial)
  if (links.length > 64) partial = true
  const steps = records.map((r) => ({ ...r.step, turn: r.step.turn - first + 1 }))
  // Don't promote an unrelated run of generic commands to reusable knowledge.
  if (
    !links.length &&
    !records.some((r) => r.outputs.size || r.step.op === 'batch' || (r.inputs.size && r.step.op !== 'run'))
  )
    return
  const flow: Workflow = { steps, links: links.slice(0, 64), partial, checks: [], stop: [] }
  return { flow, start: groups[first].end }
}
export function shape(flow: Workflow) {
  const names = new Map<string, number>(),
    ops = new Map<string, number>()
  const idx = (m: Map<string, number>, s: string) => {
    if (!m.has(s)) m.set(s, m.size + 1)
    return m.get(s)!
  }
  const port = (s: string) => idx(names, s)
  const result = procedureShape.safeParse({
    steps: flow.steps.map((s) => ({
      op: s.op,
      fn: idx(ops, s.template),
      inputs: s.inputs.map(port),
      outputs: s.outputs.map(port),
    })),
    links: flow.links.map(({ from, to, source, target, kind }) => ({
      from,
      to,
      source: port(source),
      target: port(target),
      kind,
    })),
  })
  return result.success ? result.data : undefined
}
