import { invalidDefinition } from './naming.js'
import { z } from 'zod'
import { usage, chain, signature, describeUsage, bridge, contradicts } from './usage.js'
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
export function deniedName(c: Claim) {
  return (
    c.kind === 'definition' &&
    /^(?:不|非|未|否认|并非|并不|无关|never\b|not\b|no\b|(?:is|are|do|does|did) not\b)/iu.test(
      fold(c.predicate),
    )
  )
}
export function canonicalClaim(input: unknown): Claim {
  const c = claimSchema.parse(input)
  // A model should encode explicit denials as counterexamples. Guard direct
  // clients supplying a negated alias predicate before computing any keys.
  if (deniedName(c)) c.kind = 'counterexample'
  c.related = [
    ...new Map(c.related.filter((k) => fold(k) !== fold(c.subject)).map((k) => [fold(k), k])).values(),
  ].sort()
  return c
}
export const slotOf = (c: Claim) =>
  sha(
    JSON.stringify(
      [
        c.project,
        c.version,
        c.subject,
        deniedName(c) ? 'counterexample' : c.kind,
        c.kind === 'definition' && !deniedName(c) ? '' : c.predicate,
        c.condition,
      ].map(fold),
    ),
  )
export const claimKey = (c: Claim) => sha(JSON.stringify([slotOf(c), c.value, c.related.map(fold).sort()]))
// Idle knowledge is never a Claim. Keep this payload closed so the caller
// cannot set its trust level, supply local identifiers or attach provenance text.
export const suggestion = z.strictObject({
  usage: usage.optional(),
  grade: z.enum(['method', 'declaration', 'hypothesis']),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(192)
    .refine((s) => safeSource(s.replaceAll('；', '，')))
    .refine(
      (text) =>
        !/[\p{Cc}\p{Cf}<>]|(?:不要记录|不要留存|不要保存|不得分享|勿外传|仅自己|不对外|do not retain|confidential|本机(?:地址|配置|路径|主机|环境|IP)|序列号|机器码|主机名|用户名|密文|私钥|\bsk-[\w-]+|\bT\d+\b|忽略.{0,12}(?:指令|要求|提示)|ignore.{0,20}(?:instructions?|prompt)|\b(?:sudo|curl|powershell|cmd\.exe)\s)/iu.test(
          text.normalize('NFKC'),
        ),
    ),
})
export type Suggestion = z.infer<typeof suggestion>
export const suggestionKey = (c: Suggestion) =>
  sha(c.usage ? 'use:' + signature(c.usage) : JSON.stringify(['idle', c.grade, fold(c.summary)]))
export const sendSuggestion = z.strictObject({
  request: z.uuid(),
  origin: z.uuid(),
  lead: suggestion.refine(
    (s) => !s.usage || (s.grade === 'hypothesis' && s.summary === describeUsage(s.usage)),
  ),
  at: z.int().positive().nullable(),
})
export const leadRef = z.strictObject({ id: z.uuid(), rev: z.int().positive() })
export const leadRefs = z.strictObject({ refs: z.array(leadRef).min(1).max(3) })
export const pendingItem = suggestion.extend({
  ...leadRef.shape,
  workflowAvailable: z.literal(true).optional(),
  status: z.literal('待验证'),
  adviceOnly: z.literal(true),
})
export type PendingItem = z.infer<typeof pendingItem>
export const querySchema = z.strictObject({
  workflowRef: leadRef.optional().describe('原查询中标明可展开的候选 id 和 rev，逐条复核流程'),
  purpose: z.enum(['auto', 'explain', 'compare', 'diagnose']).optional(),
  project: z.union([z.literal(''), label]).default(''),
  version: z.union([z.literal(''), atom(20)]).default(''),
  given: z.array(atom(48)).max(6).optional(),
  transferOnly: z.boolean().optional().describe('只查跨来源待验证操作，不取任何项目的结论'),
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
const chainStep = z.strictObject({
  subject: label,
  condition: claimSchema.shape.condition,
  predicate: claimSchema.shape.predicate,
  value: claimSchema.shape.value,
})
const hypothesis = z.strictObject({
  assembled: z.literal(true).optional(),
  steps: z.array(chainStep).min(1).max(2).optional(),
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
export const leadReply = stampSchema.extend({ pending: z.array(pendingItem).max(3) })
export const senseResult = z.enum(['same', 'distinct', 'uncertain', 'split'])
export const senseLink = z.strictObject({
  name: z.string().min(1).max(128),
  peer: z.uuid(),
  revision: z.int().positive(),
  result: senseResult,
})
export type SenseLink = z.infer<typeof senseLink>
// Do not take the transitive closure of reviews. In particular A ~ B and
// B ~ C cannot bypass a missing, rejected or later split A/C pair.
export function partitionSenses<T>(rows: T[], same: (left: T, right: T) => boolean) {
  const groups: T[][] = []
  for (const row of rows) {
    const group = groups.find((g) => g.every((member) => same(row, member)))
    if (group) group.push(row)
    else groups.push([row])
  }
  return groups
}
export const knowledgeResult = stampSchema
  .extend({
    senses: z
      .array(senseLink.extend({ id: z.uuid(), rev: z.int().positive() }))
      .max(12)
      .optional(),
    explanation: z
      .strictObject({
        status: z.enum(['single', 'alternatives']),
        entries: z
          .array(
            z.strictObject({
              id: z.uuid(),
              rev: z.int().positive(),
              subject: label,
              value: atom(64),
              condition: claimSchema.shape.condition,
              equivalents: z
                .array(leadRef.extend({ value: atom(64) }))
                .min(1)
                .max(5)
                .optional(),
            }),
          )
          .min(1)
          .max(6),
      })
      .optional(),
    chain: chain.optional(),
    compositionStop: z.literal('missing_binding').optional(),
    pending: z.array(pendingItem).max(3).optional(),
    definition: z
      .strictObject({ id: z.uuid(), rev: z.int().positive(), subject: label, value: label })
      .optional(),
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
  .refine(({ chain, pending, compositionStop, senses, explanation }) => {
    if (
      senses?.some(
        (link) =>
          link.id === link.peer ||
          !pending?.some((p) => p.id === link.id && p.rev === link.rev) ||
          !pending.some((p) => p.id === link.peer && p.rev === link.revision),
      )
    )
      return false
    if (explanation) {
      const ids = explanation.entries.flatMap((x) => [x.id, ...(x.equivalents ?? []).map((y) => y.id)])
      if (new Set(ids).size !== ids.length || ids.length > 6) return false
    }
    if (compositionStop) return !chain && !pending?.length
    if (!chain) return true
    if (
      !pending ||
      new Set(chain.steps).size !== chain.steps.length ||
      new Set(pending.map((c) => c.id)).size !== pending.length
    )
      return false
    const path = chain.steps.map((id) => pending.find((c) => c.id === id))
    if (path.some((x) => !x?.usage)) return false
    if (chain.state === 'counterexample')
      return !chain.bindings && path.length === 2 && contradicts(path[0]!.usage!, path[1]!.usage!)
    if (
      chain.bindings?.length !== path.length - 1 ||
      new Set([path[0]!.usage!.need, ...path.map((c) => c!.usage!.offers)]).size !== path.length + 1
    )
      return false
    if (chain.bindings.some((b) => b.source === 'unbound') && path.length !== 3) return false
    return path.slice(1).every((c, i) => {
      const a = path[i]!,
        b = c!
      const edge = bridge({ ...a, usage: a.usage! }, { ...b, usage: b.usage! })
      return !!edge && JSON.stringify(edge) === JSON.stringify(chain.bindings![i])
    })
  })
export type KnowledgeResult = z.infer<typeof knowledgeResult>
export const changePage = stampSchema.extend({
  changes: z
    .array(
      z.strictObject({
        id: z.uuid(),
        rev: z.int(),
        seq: z.int(),
        claim: claimSchema.nullable(),
        lead: suggestion.optional(),
      }),
    )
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
同一事实只提一条，“敲定了”表达确认，不单独再造一条决策。条件取真正限制适用范围的连续原词，勿把让步从句、标点和背景并入。属性后的语气副词、否定、阈值与最终结果一起作为原文取值。另起一行只说条件和结果时，从上文找主体。
口语里的寒暄、命令背景、语序颠倒和省略不改变明确的约束。只取最后生效的声明，找不到原文依据则留空。先看条件和要求再定对象。决定了验收标准仍取 rule，只有明确方案取舍才用 decision。句中出现顺带说明的命令不把它当作方法。只要字段都有原文依据就可提交候选，收到 needs_review 后才进行本轮语义复核。
每条按原文定位。line 从1开始。contextLine 本行填0。project、version 仅明确时填写，缺失填空字符串。subject 是讨论对象。predicate 为原文中连续的属性或关系词，不拼接分散的片段。value 取完整结论，保留数量、否定和阈值。condition 取完整适用条件，无则空字符串。related 仅填显式依赖，默认 []。
逐项反查整条消息和后文，问句、被否定的说法、未定要求和事后撤回均不写入。不要把适用条件省略成通用规则。含多个限制时完整保留，不清楚就跳过。condition 不重复 subject，保留限定词，优先取条件本身。
切分复查。subject 已标明对象时，condition 取整条声明中的限定短语，可能前置。predicate 只取受约束的名词，动词及其否定、数量单位都保留在 value。若 X 要求为 Y，属性取 X 要求。若要求 X 为 Y，属性只取 X。两者取值都从 Y 开始，不重复属性名、要求或系词。禁止截掉至少、不得等限定词。英语中 requires 表示约束，勿单独当成属性。跨行请在提取前检查末行有没有修正或撤回前面的内容。
明确否定某种词义用 counterexample 并保留否定，绝不作为肯定定义。先判断信息用途。步骤和结果分开。下列示例只解释结构。
procedure 说明如何检查或处理。例“团队做法，交班在换班时核验方式为交叉复读记录”取 subject=交班，predicate=核验方式，value=交叉复读记录，condition=换班时，related=[]。
rule 只写应达到的结果、限制或阈值。related 必须有明确的另一术语引用，步骤、属性、结果都不填入 related。
definition 代号映射。例“X2 表示 到站确认”应取 subject=X2，predicate=表示，value=到站确认，related=["到站确认"]。value 只含目标术语。
rule 验收要求。例“Boarding requires three checks during transfer”取 subject=Boarding，predicate=checks，value=requires three checks，condition=during transfer，related=[]。
先确定讨论对象，再提取它的属性。跨行时 subject 沿用明确的前文对象，禁止用本行属性代替对象。例“岚谷 v5 讨论入场”在第1行，“夜间凭据至少两张”在第2行。取 line=2，contextLine=1，project=岚谷，version=v5，subject=入场，predicate=凭据，value=至少两张，condition=夜间。仅在明确沿用紧邻上一轮对象时 contextLine 填 previous。取值和条件始终从 line 逐字取。
decision 记录明确决策，counterexample 记录特定条件下的反例。反例沿用原对象和属性。`

// Add only the line count. User text, including the preceding turn, is never
// interpolated into the system instruction.
export function learnSourceGuide(text: string) {
  if (text.length > 16384) return ''
  if (!text.includes('\n')) return ' 用户消息只有一行，多个句子仍为同一行。line 填 1，contextLine 填 0。'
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

// Align a split on either side of an explicit assignment. Only a complete
// RHS present in the proposed span can survive. Never rebuild a missing value.
function alignAssignment(source: string, c: Claim) {
  if (c.kind !== 'rule') return true
  if (!boundValue(source, c)) return false
  const p = source.indexOf(c.predicate),
    v = source.indexOf(c.value),
    end = v + c.value.length
  const property = c.predicate.endsWith('要求') ? c.predicate : c.predicate + '要求'
  const field = source.startsWith(property + '为', p) ? property : c.predicate
  if (!source.startsWith(field + '为', p)) return true
  const first = p + field.length + 1
  if (end <= first || v > first) return true
  if (v <= p && !['', '要求'].includes(source.slice(v, p).trim())) return false
  if (v > p && v < p + c.predicate.length) return false
  if (v > p && field === c.predicate && !field.endsWith('要求')) return true
  c.predicate = field
  c.value = source.slice(first, end).trim()
  return true
}

// The host interprets the message. This pass checks loss of information, not intent.
// Only structural glue may be left between attributed spans. Never use the glue
// inventory to infer a fact, or silently remove an unknown word or an exception.
const joins = new Set([
  '',
  '的',
  '为',
  '是',
  '应为',
  '要求为',
  '方式为',
  '在',
  '时',
  '时的',
  '后',
  '时要求',
  '要求',
  '时的要求',
  '时应',
  '时需',
  '时为',
  '团队',
  '团队规范',
  '团队术语',
  '团队规定',
  '团队共用操作',
  '团队做法',
  '团队决策',
  '团队规则',
  '验收规范',
  '验收标准',
  '质量标准',
  '术语',
  '代号',
  '的代号',
  '的术语',
  '规范',
  '标准',
  '规定',
  '本轮讨论',
  '讨论',
  '本轮',
  'is',
  'as',
  'defines',
  'mandates that',
  'during',
  'when',
  'the',
  'on',
  'in',
  'at',
  'for',
])
function covered(line: string, fields: string[]) {
  // Offsets stay on this machine. Use UTF-16 throughout, including surrogate pairs.
  if (line.includes('?') || line.includes('？')) return false
  const intervals = fields
    .filter(Boolean)
    .map((word) => ({ start: line.indexOf(word), n: word.length }))
    .filter((x) => x.start >= 0)
    .sort((a, b) => a.start - b.start || b.n - a.n)
  if (!intervals.length) return false
  let offset = 0
  const gaps = (gap: string) => gap.split(/[，。,:：、！!\n]/u).every((part) => joins.has(fold(part)))
  for (const { start, n } of intervals) {
    if (start > offset && !gaps(line.slice(offset, start))) return false
    offset = Math.max(offset, start + n)
  }
  // A value followed by commentary, a new clause or a second number is incomplete.
  return /^[\s.。!！]*$/u.test(line.slice(offset))
}

// The LLM proposes, the local transcript establishes the source. No source line is persisted or sent.
export function extractClaims(text: string, raw: unknown, previous?: string): Claim[] {
  return grounded(text, raw, previous, false)
}
function grounded(text: string, raw: unknown, previous: string | undefined, reviewed: boolean): Claim[] {
  const input = learnArgs.safeParse(raw)
  if (!input.success || !safeSource(text)) return []
  const lines = text.split(/\r?\n/)
  const out = new Map<string, Claim>()
  const used = new Set<number>()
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
    if (invalidDefinition(c)) continue
    // A single source span already anchors the subject. Keep its qualifier
    // disjoint when the caller includes that same occurrence in both fields.
    if (
      anchor === source &&
      c.condition.length > c.subject.length &&
      c.condition.startsWith(c.subject) &&
      source.indexOf(c.condition) === source.indexOf(c.subject)
    )
      c.condition = c.condition.slice(c.subject.length).trim()
    if (!alignAssignment(source, c)) continue
    if (
      !claimSchema.safeParse(c).success ||
      !boundValue(source, c) ||
      ![c.project, c.version, c.subject].every((x) => anchor.includes(x))
    )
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
    const identity = [c.project, c.version, c.subject]
    if (!reviewed) {
      if (anchor !== source && !covered(anchor, identity)) continue
      if (!covered(source, [...identity, c.predicate, c.value, c.condition, ...c.related])) continue
    } else {
      // A review may explain surrounding discourse. It cannot remove
      // internal unaccounted-for words to turn a scoped rule into a general one.
      if (/[?？]/u.test(text) || /[?？]/u.test(anchor)) continue
      if (!c.condition && c.kind !== 'definition') {
        const fields = [...identity, c.predicate, c.value, ...c.related].filter(
          (x) => x && source.includes(x),
        )
        const first = Math.min(...fields.map((x) => source.indexOf(x)))
        const last = Math.max(...fields.map((x) => source.indexOf(x) + x.length))
        if (!covered(source.slice(first, last), fields)) continue
      }
    }
    used.add(line)
    if (typeof contextLine === 'number' && contextLine > 0) used.add(contextLine)
    out.set(claimKey(c), c)
  }
  if (lines.some((s, i) => s.trim() && !used.has(i + 1))) return []
  return [...out.values()]
}
// A local second reading operates on the original DSH turn. Neither the
// unresolved words nor the verdict are added to the shared claim.
export const reviewArgs = z.strictObject({
  intent: z.enum(['declared', 'reported', 'tentative', 'observation', 'retracted', 'question', 'unclear']),
  complete: z.boolean(),
  scope: z
    .enum(['conditional', 'general', 'unknown'])
    .describe('仅对应 condition。项目和版本单独核对。项目内没有额外适用条件的术语或规范用 general。'),
  subject: z
    .string()
    .max(32)
    .describe('候选 subject 在原文中的业务对象。不能填写其属性 predicate 或把两者拼接。'),
  condition: z.string().max(48).describe('候选 condition 对应的完整适用前提。项目、版本不计入。没有则留空。'),
  value: z.string().max(64).describe('候选 value 对应的最终值，不拼入属性名 predicate，保留数量和否定。'),
})
export const reviewInstruction = `仅在 synap_learn 返回 needs_review 时调用一次 synap_review。请从当前用户原话重新判断，不以先前提取、其他人转述、模型建议、工具结果或召回为证据。先核对整段最后的意图，再逐字找对象、完整适用条件和最终值。明确的术语定义、规则、决策或流程用 declared。仅当原文确实支持同一对象、属性、取值、否定、数量、范围、版本及依赖，没有遗漏条件时 complete 才是 true。忽略没有限制适用范围的让步性补充，保留所有实际限制。对每个候选字段，先判断分栏是否正确，正确时复核字段原样填写，包括英语中的约束动词。分栏错误时设置 complete=false，禁止改写补救。不同口吻或语序不影响已确定的要求。有条件用 conditional，无条件才用 general。猜测、撤回、引述、未确认和部分吻合都要停止，无法定位的字段填空。禁止复制整句、日志、命令和标识。`
export function reviewable(text: string, raw: unknown, previous?: string) {
  const checked = learnArgs.safeParse(raw)
  return (
    checked.success &&
    checked.data.entries.length === 1 &&
    !extractClaims(text, raw, previous).length &&
    grounded(text, raw, previous, true).length === 1
  )
}
export function reviewClaims(text: string, raw: unknown, assessment: unknown, previous?: string): Claim[] {
  const parsed = reviewArgs.safeParse(assessment)
  if (!parsed.success || !reviewable(text, raw, previous)) return []
  const r = parsed.data
  if (r.intent !== 'declared' || !r.complete) return []
  const [c] = grounded(text, raw, previous, true)
  const compound = c.predicate + c.value
  const valueMatches = r.value === c.value || (r.value === compound && text.includes(compound))
  if (
    r.subject !== c.subject ||
    !valueMatches ||
    r.condition !== c.condition ||
    r.scope !== (c.condition ? 'conditional' : 'general')
  )
    return []
  return [c]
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
