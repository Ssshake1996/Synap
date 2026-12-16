import { z } from 'zod'

// Language-independent primitives. Combining them creates a method without adding a topic.
// The symbol catalogue is data only. Nothing in this module executes a template.
export const factors = {
  arrival: '事件到达顺序 / arrival order',
  boundary: '边界前后 / boundary crossing',
  repetitions: '重放次数 / replay count',
  age: '相同负载下的等待时长 / age',
  session: '原会话与新会话 / session',
  refresh: '加载前后 / refresh',
  concurrency: '并行度 / concurrency',
  isolation: '隔离级别 / isolation',
}
export const measures = {
  revision: '可见版本 / visible revision',
  value: '生效值 / effective value',
  count: '副作用次数 / side effects',
  duration: '耗时 / duration',
  date: '业务归属日 / business date',
  status: '状态 / status',
}
export const scopes = {
  snapshot: '全量快照 / full snapshot',
  delta: '增量事件 / incremental delta',
  transaction: '事务 / transaction',
  record: '独立记录 / record',
  session: '会话 / session',
  process: '服务进程 / process',
}
export const symbols = {
  pgShow: ['postgresql', 'SHOW <setting>', 'read', '本会话生效值，不代表其他连接'],
  pgPending: [
    'postgresql',
    'SELECT setting, pending_restart FROM pg_settings WHERE name = <setting>',
    'read',
    '核对生效值与待重启标记，禁止据此自动重启',
  ],
  pgReload: ['postgresql', 'SELECT pg_reload_conf()', 'signal', '仅发出加载信号，须独立读回'],
  nginxCheck: ['nginx', 'nginx -t', 'check', '仅检查配置，未加载'],
  nginxReload: ['nginx', 'nginx -s reload', 'signal', '须另行授权并核对服务实际行为'],
  unitStatus: ['systemd', 'systemctl status <unit>', 'read', '只报告单元状态'],
  unitRestart: ['systemd', 'systemctl restart <unit>', 'restart', '改变进程，须另行授权并独立核验'],
} as const
export const symbolSchema = z.enum(Object.keys(symbols) as (keyof typeof symbols)[])
export type SymbolId = z.infer<typeof symbolSchema>
export const dimensions = z.strictObject({
  factor: z.enum(factorsKeys(factors)),
  measure: z.enum(factorsKeys(measures)),
  scope: z.enum(factorsKeys(scopes)),
  unit: z.enum(['ordinal', 'scalar', 'items', 'ms', 'day', 'boolean']),
  operation: symbolSchema.optional(),
})
function factorsKeys<T extends Record<string, string>>(table: T) {
  return Object.keys(table) as (keyof T & string)[]
}
export const patternSchema = dimensions
  .extend({
    direction: z.enum(['lower', 'higher', 'different']),
  })
  .superRefine((p, c) => {
    const units = {
      revision: 'ordinal',
      count: 'items',
      duration: 'ms',
      date: 'day',
      value: 'scalar',
      status: 'boolean',
    }
    if (
      p.unit !== units[p.measure] ||
      (['scalar', 'boolean'].includes(p.unit) && p.direction !== 'different')
    )
      c.addIssue({ code: 'custom', message: '测量类型、方向或单位不匹配' })
    if (
      p.operation &&
      (symbols[p.operation][2] !== 'read' ||
        (p.operation === 'unitStatus'
          ? p.measure !== 'status' || p.scope !== 'process'
          : p.measure !== 'value' || p.scope !== 'session'))
    )
      c.addIssue({ code: 'custom', message: '操作不能证明此测量结果' })
  })
export type Pattern = z.infer<typeof patternSchema>
export const facet = dimensions.partial().extend({ direction: patternSchema.shape.direction.optional() })
export type Facet = z.infer<typeof facet>
export const directions = { lower: '低于基线', higher: '高于基线', different: '与基线不同' }
export const treatments: Record<Pattern['factor'], [string, string]> = {
  arrival: ['按版本升序回放', '倒序回放相同集合'],
  boundary: ['在边界前取样', '固定时区在边界后取样'],
  repetitions: ['执行一次', '重放相同输入'],
  age: ['不等待', '等时等待'],
  session: ['原会话读回', '等权限新会话读回'],
  refresh: ['加载前取样', '经授权加载后取样'],
  concurrency: ['串行执行', '并行执行相同集合'],
  isolation: ['以基线隔离级别执行', '改变隔离级别后执行'],
}
export function patternTitle(p: Pattern) {
  return [scopes[p.scope], factors[p.factor], measures[p.measure], directions[p.direction]].join(' · ')
}
export function procedure(p: Pattern) {
  const [a, b] = treatments[p.factor]
  const read =
    '独立读回' +
    measures[p.measure] +
    ' (' +
    p.unit +
    ')' +
    (p.operation ? ' ' + symbols[p.operation][1] : '')
  return [a, read, '恢复同一初态', b, read, '独立重复两组并核对方向']
}
export function terms(p: Facet) {
  return Object.entries(p)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => 'facet.' + k + '.' + v)
    .sort()
}
export function compatible(wanted: Facet, candidate: Pattern) {
  const have = new Set(terms(candidate))
  return terms(wanted).every((t) => have.has(t))
}
export const conceptEntry = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  rev: z.int().positive(),
  n: z.int().positive(),
  state: z.enum(['candidate', 'corroborated', 'verified', 'contested', 'retired', 'disabled']),
  definition: facet
    .extend({
      parent: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
    })
    .nullable(),
})
export const conceptRef = conceptEntry.pick({ id: true, rev: true })
export const catalogPage = z.object({
  entries: z.array(conceptEntry).max(64),
  through: z.int().nonnegative(),
  more: z.boolean(),
})
export const directory = { factors, measures, scopes, symbols, directions, treatments }
