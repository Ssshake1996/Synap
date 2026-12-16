import { z } from 'zod'
import { sha } from './method.js'

// Labels denote shared concepts, never paths, account handles or user-supplied executable text.
export function safeSource(text: string) {
  return (
    text.length <= 16384 &&
    !/[\\/@`$|{};=]|(?:https?|file):|\b(?:\d{1,3}\.){3}\d+|[a-z0-9_-]{27,}|[a-f\d]{16,}|\d{8,}|(?:password|passwd|secret|token|api[ _-]?key|authorization|bearer|private|local.only|do not share|密码|账号|帐号|用户ID|凭证|密钥|口令|仅本地|私人|私密|保密|不(?:要|能|可|许)?(?:向团队)?(?:上传|上行|分享|共享|外传|公开|同步))/iu.test(
      text.normalize('NFKC'),
    )
  )
}
const atom = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._+#%\-·]*$/u)
    .refine(safeSource)
const label = atom(32)
export const claimSchema = z.strictObject({
  project: z.union([z.literal(''), label]).default(''),
  version: z.union([z.literal(''), atom(20)]).default(''),
  subject: label,
  kind: z.enum(['definition', 'rule', 'decision', 'procedure', 'counterexample']),
  predicate: atom(24),
  value: atom(64),
  condition: z.union([z.literal(''), atom(48)]),
  related: z.array(label).max(4),
})
export type Claim = z.infer<typeof claimSchema>
export const fold = (s: string) => s.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ')
export function canonicalClaim(input: unknown): Claim {
  const c = claimSchema.parse(input)
  c.related = [
    ...new Map(c.related.filter((k) => fold(k) !== fold(c.subject)).map((k) => [fold(k), k])).values(),
  ].sort()
  return c
}
export const slotOf = (c: Claim) =>
  sha(
    JSON.stringify(
      [c.project, c.version, c.subject, c.kind, c.kind === 'definition' ? '' : c.predicate, c.condition].map(
        fold,
      ),
    ),
  )
export const claimKey = (c: Claim) => sha(JSON.stringify([slotOf(c), c.value, c.related.map(fold).sort()]))
export const querySchema = z.strictObject({
  project: z.union([z.literal(''), label]).default(''),
  version: z.union([z.literal(''), atom(20)]).default(''),
  given: z.array(atom(48)).max(6).optional(),
  terms: z.array(label).min(1).max(4),
})
export type KnowledgeQuery = z.infer<typeof querySchema>
export const submission = z.strictObject({
  request: z.uuid(),
  origin: z.uuid(),
  claim: claimSchema,
  at: z.int().positive(),
})
export type Submission = z.infer<typeof submission>
export const itemSchema = z.strictObject({
  id: z.uuid(),
  rev: z.int().positive(),
  claim: claimSchema,
  source: z.enum(['declaration', 'operator']),
  depth: z.int().min(0).max(2),
})
export type ClaimItem = z.infer<typeof itemSchema>
export const stampSchema = z.strictObject({ epoch: z.uuid(), sequence: z.int().nonnegative() })
const hypothesis = z.strictObject({
  status: z.literal('hypothesis'),
  subject: label,
  condition: claimSchema.shape.condition,
  predicate: claimSchema.shape.predicate,
  value: claimSchema.shape.value,
  support: z.int().min(2),
})
export const comparisonSchema = z.strictObject({
  id: z.uuid(),
  revision: z.int().positive(),
  a: z.uuid(),
  b: z.uuid(),
  reason: z.enum(['counterexample', 'cost', 'capability', 'sample']),
})
export const effortReport = z.strictObject({
  request: z.uuid(),
  origin: z.uuid(),
  id: z.uuid(),
  rev: z.int().positive(),
  ms: z.int().min(1).max(3600000),
})
export const procedureVote = z.strictObject({
  id: z.uuid(),
  revision: z.int().positive(),
  installation: z.uuid(),
  protocol: z.literal('procedure-repeat-v1'),
  times: z.array(z.int().positive().max(3600000)).length(4),
  checks: z.array(z.boolean()).length(4),
})
export const knowledgeResult = stampSchema.extend({
  comparison: comparisonSchema.optional(),
  preferred: z.uuid().optional(),
  unconfirmed: z.array(z.uuid()).max(8).optional(),
  experiment: z.strictObject({ strategy: atom(64), disproof: atom(64) }).optional(),
  candidates: z.array(label).max(3),
  hypotheses: z.array(hypothesis).max(3),
  state: z.enum(['match', 'unknown', 'conflict', 'insufficient', 'stale', 'offline']),
  items: z.array(itemSchema).max(8),
  adviceOnly: z.literal(true),
})
export type KnowledgeResult = z.infer<typeof knowledgeResult>
export const changePage = stampSchema.extend({
  changes: z
    .array(z.strictObject({ id: z.uuid(), rev: z.int(), seq: z.int(), claim: claimSchema.nullable() }))
    .max(128),
})
export const learnArgs = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        line: z.int().min(1).max(128),
        contextLine: z
          .union([z.int().min(0).max(128), z.literal('previous')])
          .optional()
          .describe('本行填 0。当前消息较早行填其行号。仅显式沿用上一轮对象时填 previous。'),
        project: z.string().default(''),
        version: z.string().default(''),
        subject: z.string(),
        kind: claimSchema.shape.kind,
        predicate: z.string(),
        value: z.string(),
        condition: z.string(),
        related: z.array(z.string()).max(4),
      }),
    )
    .max(6),
})
export const learnInstruction = `提取用户明确声明的团队知识。保留技术原词，不要求预建项目。只记录可共享短语。跳过提问、推测、转述、举例、单次观察、助手或工具回显和召回，不推断必需或最优。空结果 entries=[]。禁止原句、命令、账号、日志、凭证和本机标识。
每条按原文定位。line 从1开始。contextLine 本行填0。project、version 仅明确时填写，缺失填空字符串。subject 是讨论对象。predicate 为原文属性或关系词。value 取完整结论，保留数量、否定和阈值。condition 取完整适用条件，无则空字符串。related 仅填显式依赖，默认 []。
先判断信息用途。步骤和结果分开。下列示例只解释结构。
procedure 说明如何检查或处理。例“团队做法，交班在换班时核验方式为交叉复读记录”取 subject=交班，predicate=核验方式，value=交叉复读记录，condition=换班时，related=[]。
rule 只写应达到的结果、限制或阈值。related 必须有明确的另一术语引用，步骤、属性、结果都不填入 related。
definition 代号映射。例“X2 表示 到站确认”应取 subject=X2，predicate=表示，value=到站确认，related=["到站确认"]。value 只含目标术语。
rule 验收要求。例“Boarding requires three checks during transfer”取 subject=Boarding，predicate=checks，value=requires three checks，condition=during transfer，related=[]。
先确定讨论对象，再提取它的属性。跨行时 subject 沿用明确的前文对象，禁止用本行属性代替对象。例“岚谷 v5 讨论入场”在第1行，“夜间凭据至少两张”在第2行。取 line=2，contextLine=1，project=岚谷，version=v5，subject=入场，predicate=凭据，value=至少两张，condition=夜间。仅在明确沿用紧邻上一轮对象时 contextLine 填 previous。取值和条件始终从 line 逐字取。
decision 记录明确决策，counterexample 记录特定条件下的反例。反例沿用原对象和属性。`

// Add only the line count. User text, including the preceding turn, is never
// interpolated into the system instruction.
export function learnSourceGuide(text: string) {
  if (!text.includes('\n') || text.length > 16384) return ''
  const count = text.split('\n').length
  return (
    ' 本条消息共 ' +
    count +
    ' 行。调用 synap_learn 前先逐行确定语境。若一行指定讨论的对象，下一行才给出属性与取值，必须分开定位。contextLine 填对象所在行号，subject 从该行逐字取。line 填结论所在行号，predicate 和 value 从结论行逐字取。项目、版本和 subject 必须都在 contextLine 对应的同一行中。不能把属性再当作 subject，不能用 0 代替前一行号。跨行指代不清就留空 entries。'
  )
}

// A structural containment check. Never accept a selected suffix when the model
// silently skipped a qualifier between the attribute and its value.
function boundValue(source: string, c: Claim) {
  if (c.kind !== 'rule') return true
  const start = source.indexOf(c.predicate),
    end = source.indexOf(c.value)
  if (start < 0 || end < 0) return false
  if (start >= end)
    return (
      (c.value.includes(c.predicate) && start < end + c.value.length) ||
      (start >= end + c.value.length &&
        source.slice(end + c.value.length, start).trim() === '' &&
        source.slice(0, end).trimEnd().endsWith(c.subject))
    )
  const gap = source.slice(start + c.predicate.length, end).trim()
  return ['', '为', '应为', '要求为', '是', 'is', ':', '：'].includes(gap)
}

// The LLM proposes, the local transcript establishes the source. No source line is persisted or sent.
export function extractClaims(text: string, raw: unknown, previous?: string): Claim[] {
  const input = learnArgs.safeParse(raw)
  if (!input.success || !safeSource(text)) return []
  const lines = text.split(/\r?\n/)
  const out = new Map<string, Claim>()
  for (const { line, contextLine, ...entry } of input.data.entries) {
    const source = lines[line - 1]
    if (!source || source.length > 1024 || !claimSchema.safeParse(entry).success) continue
    const anchor =
      contextLine === undefined || contextLine === 0 || contextLine === line
        ? source
        : contextLine === 'previous'
          ? previous
          : contextLine < line
            ? lines[contextLine - 1]
            : undefined
    if (!anchor || anchor.includes('\n') || anchor.length > 1024 || !safeSource(anchor)) continue
    const c = canonicalClaim(entry)
    if (!boundValue(source, c) || ![c.project, c.version, c.subject].every((x) => anchor.includes(x)))
      continue
    // Bind free-form relation names too. A generic relation verb adds no source text.
    if (
      !source.includes(c.predicate) &&
      ![
        'definition',
        '指向',
        '定义',
        '别名',
        '规则',
        '要求',
        '条件',
        '决策',
        '验证',
        '操作',
        '反例',
        c.kind,
      ].includes(c.predicate)
    )
      continue
    if (![c.value, c.condition, ...c.related].every((word) => source.includes(word))) continue
    if (c.value === source.trim() || fold(c.subject) === fold(c.project) || c.value === c.subject) continue
    out.set(claimKey(c), c)
  }
  return [...out.values()]
}
export const keywords = (c: Claim) =>
  [c.subject, c.predicate, c.value, c.condition, ...c.related].filter(Boolean).map(fold)
export const describeClaim = (c: Claim) =>
  [c.subject, c.predicate, c.value, c.condition, ...c.related].filter(Boolean).join(' ')
export function lexemes(parts: string[]) {
  const keys = new Set<string>()
  for (const x of parts.map(fold)) {
    keys.add(x)
    for (const word of x.match(/[a-z0-9_+#.\-]+|\p{Script=Han}+/gu) ?? []) {
      keys.add(word)
      if (/\p{Script=Han}/u.test(word))
        for (let i = 1; i < word.length; i++) keys.add(word.slice(i - 1, i + 1))
    }
  }
  return [...keys]
}
