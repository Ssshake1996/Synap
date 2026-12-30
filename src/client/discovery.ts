import { lookupOnly, nameForm } from '../shared/naming.js'
import { safeSource, fold } from '../shared/claims.js'
import { publicSymbol, details, vocabulary, type Detail } from '../shared/discovery.js'
import type { Projection } from './objects.js'
import type { Digest } from './digest.js'

type Source = 'word' | 'symbol' | 'field'
export type Candidate = {
  ref: string
  via: Source
  token: string
  tool?: number
  context?: 'label' | 'repeated' | 'compound' | 'slot'
}
export type Concept = { name: string; local: boolean; via: Source; meaning?: string; ref: string }
export type Check = { detail: Detail; refs: string[]; use: number }
export type Discovery = {
  concepts: Concept[]
  checks: Check[]
  proposed: number
  invalid: number
  clues?: string[]
}
type Citations = {
  lookup: boolean
  names: Map<string, Concept>
  declared?: { subject: string; value: string }
}
const citations = new WeakMap<object, Citations>()
const word = /^(?:[\p{Script=Han}]{2,12}|[a-zA-Z][a-zA-Z_-]{1,22})$/u
const eligible = (s: string) =>
  word.test(s) &&
  safeSource(s) &&
  !/^(?:T\d|K\d|field|name|uid|id|host|role|group|status|target|type|key|value|owner|source|member|scope|version|generation|resource|password|username|address|user|path|url|account|endpoint|tenant|project|主机|用户|名称|编号|地址|账号|对象|资源|目标|组名|字段|文件|路径|参数)$/iu.test(
    s,
  )
// Only opaque token positions for unknown words. Quoted labels, repeated
// multi-character spans and schema columns provide boundaries, not meanings.
export function localSpans(text: string) {
  const found = new Set<string>()
  for (const m of text.matchAll(/(?:[「“【`])([\p{L}_-]{2,23})[」”】`]/gu))
    if (eligible(m[1]) && nameForm(m[1]) !== 'clause') found.add(m[1])
  for (const m of text.matchAll(/(?:^|\s)([\p{Script=Han}]{2,10})(?=\s|[。；，,]|$)/gu))
    if (eligible(m[1]) && nameForm(m[1]) !== 'clause') found.add(m[1])
  const runs = text.slice(0, 1200).match(/[\p{Script=Han}]{3,}/gu) ?? []
  const seen = new Set<string>()
  for (const r of runs) {
    for (let i = 0; i + 3 <= r.length; i++) {
      const k = r.slice(i, i + 3)
      if (!seen.has(k)) {
        seen.add(k)
        continue
      }
      let n = 3
      while (
        n < 12 &&
        i + n < r.length &&
        text.indexOf(r.slice(i, i + n + 1)) !== text.lastIndexOf(r.slice(i, i + n + 1))
      )
        n++
      const value = r.slice(i, i + n)
      if (eligible(value) && nameForm(value) !== 'clause' && ![...found].some((x) => x.includes(value)))
        found.add(value)
      i += n - 1
      if (found.size >= 16) break
    }
  }
  return found
}
export function cite(input: Pick<Digest, 'goal' | 'tools'>, p: Projection, goal: string, spans: Set<string>) {
  const names = new Map<string, Concept>(),
    refs: Candidate[] = []
  const bySlot = new Map([...p.hidden].map(([k, v]) => [v, k]))
  const bound = new Set(input.tools.flatMap((t) => t.shape?.rows.flat() ?? []))
  const add = (token: string, value: string, via: Source, tool?: number) => {
    const literal = publicSymbol.safeParse(fold(value))
    const name = literal.success ? literal.data : value
    if (
      names.size >= 12 ||
      (!literal.success && (!eligible(value) || p.blocked.has(value) || bound.has(token)))
    )
      return
    if ([...names.values()].some((x) => x.name === name)) return
    const form = nameForm(name, via === 'field')
    if (form === 'clause') return
    const context =
      via !== 'word'
        ? undefined
        : form === 'compound'
          ? 'compound'
          : input.goal.indexOf(token) !== input.goal.lastIndexOf(token)
            ? 'repeated'
            : ['「', '“', '【', '`'].some((q) => goal.includes(q + value))
              ? 'label'
              : 'slot'
    const ref = 'K' + (names.size + 1)
    names.set(ref, { name, local: !literal.success, via, ref })
    refs.push({ ref, via, token, ...(context ? { context } : {}), ...(tool === undefined ? {} : { tool }) })
  }
  for (const token of input.goal) {
    if (publicSymbol.safeParse(token).success) {
      add(token, token, 'symbol')
      continue
    }
    const name = bySlot.get(token)
    if (
      name &&
      !bound.has(token) &&
      (spans.has(name) ||
        (/^[A-Za-z][A-Za-z_]+$/.test(name) &&
          (input.goal.filter((x) => x === token).length > 1 || /[_A-Z]/.test(name.slice(1)))))
    )
      add(token, name, 'word')
  }
  for (const [i, t] of input.tools.entries()) {
    if (!t.shape?.rows.length || t.uncertain || t.host !== 'ok') continue
    for (const col of t.shape.columns) {
      const value = bySlot.get(col)
      if (value?.startsWith('field:')) add(col, value.slice(6), 'field', i)
      else if (publicSymbol.safeParse(col).success) add(col, col, 'field', i)
    }
  }
  // Exact, complete affirmative citation only. No dictionary definition can
  // be supplied by the model. Compound/conditional statements stay usages.
  const match = goal
    .trim()
    .match(/^([\p{L}\p{N}_-]{2,23})\s*(?:表示|是指|指的是|意为|means)\s*([\p{L} ]{2,32})[.。]?$/iu)
  const declared =
    match &&
    safeSource(goal) &&
    !/(?:未|不|非|否|疑|或|可能|并|暂|仅|假设|示例|比如|如果|撤销|改为|似乎|never|\bnot\b)/iu.test(goal)
      ? { subject: fold(match[1]), value: match[2].trim() }
      : undefined
  citations.set(input, {
    names,
    declared,
    lookup: !declared && !input.tools.length && lookupOnly(goal, input.goal),
  })
  return refs
}
export function bareLookup(d: Digest) {
  return citations.get(d)?.lookup === true
}
export function discover(
  d: Digest,
  raw: { concepts?: unknown; checks?: unknown },
  clean: (s: string) => boolean,
): Discovery {
  const refs = citations.get(d)
  if (
    !d.goal.some((x) => !/^T[0-9]+$/.test(x) && !publicSymbol.safeParse(x).success) &&
    !d.tools.some((t) => t.shape)
  )
    return { concepts: [], checks: [], proposed: 0, invalid: 0 }
  const cs = Array.isArray(raw.concepts) ? raw.concepts.slice(0, 6) : []
  const selected = new Map<string, Concept>()
  const checks: Check[] = []
  let invalid = 0
  const ids = (list: unknown) =>
    Array.isArray(list)
      ? [...new Set(list.filter((x): x is string => typeof x === 'string'))].slice(0, 6)
      : []
  const candidates = ids(cs)
  for (const id of candidates) {
    const term = refs?.names.get(id)
    if (!term) {
      invalid++
      continue
    }
    if (
      term.via === 'field' &&
      !d.tools.some((t) => t.shape?.columns.includes(d.candidates?.find((x) => x.ref === id)?.token ?? ''))
    )
      continue
    selected.set(id, {
      ...term,
      ...(refs?.declared?.subject === fold(term.name) ? { meaning: refs.declared.value } : {}),
    })
  }
  const publicTokens = new Set([...d.goal, ...d.tools.flatMap((t) => t.shape?.columns ?? [])])
  for (const c of (Array.isArray(raw.checks) ? raw.checks : []).slice(0, 3)) {
    if (!c || typeof c !== 'object') continue
    const links = ids(c.refs).filter((x) => selected.has(x))
    if (!links.length) {
      invalid++
      continue
    }
    const terms = links
      .map((x) => selected.get(x)!)
      .filter((x) => !x.local)
      .map((x) => x.name)
      .slice(0, 3)
    const punct = (s: unknown) => (typeof s === 'string' ? s.replaceAll('；', '，') : s)
    const result = details.safeParse({
      terms,
      condition: punct(
        d.temporal && typeof c.condition === 'string' && c.condition && !c.condition.includes(d.temporal)
          ? d.temporal + '，' + c.condition
          : c.condition || d.temporal || '',
      ),
      operation: punct(c.operation),
      verify: punct(c.verify),
    })
    if (!result.success) {
      invalid++
      continue
    }
    const detail = result.data
    const text = [detail.operation, detail.verify, detail.condition].join(' ')
    if (
      !clean(text) ||
      !safeSource(text) ||
      (text.match(/[a-zA-Z0-9_]+/g) ?? []).some((t) => !vocabulary.has(fold(t)) || !publicTokens.has(fold(t)))
    ) {
      invalid++
      continue
    }
    checks.push({ detail, refs: links, use: Number.isInteger(c.use) ? c.use : -1 })
  }
  return { concepts: [...selected.values()], checks, proposed: cs.length, invalid }
}
