import { mkdirSync, readFileSync, writeFileSync, existsSync, linkSync, unlinkSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { collect, index, hash, positions, type Scope } from './collect.js'
import { counts, replay, type Trace } from './replay.js'
import { agree, flags, labels, match, summary, type Label, type Flags } from './score.js'
import { report } from './report.js'
import { aggregateRow } from './pool.js'
import type { Extract } from '../../src/client/observe.js'

export class Stop extends Error {}
export type Batch = { dir: string; roots: string[]; project?: string }
type Marker = {
  phase: 'history' | 'prospective'
  scope: Omit<Scope, 'project'>
  salt: string
  rows: ReturnType<typeof index>
  inventory: ReturnType<typeof collect>['counts']
}
type Seal = { batch: string; answers: Label[]; disagreements: number }
const read = (d: string, name: string) => JSON.parse(readFileSync(join(d, name + '.json'), 'utf8'))
function write(d: string, name: string, data: unknown) {
  const path = join(d, name + '.json')
  const tmp = join(d, '.' + randomUUID() + '.tmp')
  writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  try {
    linkSync(tmp, path)
  } finally {
    unlinkSync(tmp)
  }
}
function load(d: string) {
  const meta: Marker = read(d, 'manifest')
  if (!meta.rows.length) throw new Stop('没有获准样本')
  return meta
}

export function freeze(b: Batch, scope: Marker['scope'], history: boolean) {
  const salt = randomUUID()
  if (existsSync(b.dir)) throw new Stop('批次已存在，请保留原批次')
  const { counts, items } = collect(b.roots, { ...scope, project: b.project })
  const rows = index(items, salt)
  const meta: Marker = { phase: history ? 'history' : 'prospective', scope, salt, rows, inventory: counts }
  mkdirSync(b.dir, { mode: 0o700 })
  write(b.dir, 'manifest', meta)
  write(
    b.dir,
    'positions',
    rows.map(({ id, start }, i) => ({ id, start, events: positions(items[i].events) })),
  )
  const forms = rows.map(({ id }) => ({ id, decision: 'pending', opportunities: [] }))
  for (const who of ['A', 'B']) write(b.dir, 'review-' + who, forms)
  return {
    phase: meta.phase,
    sessions: rows.length,
    projects: new Set(rows.map((x) => x.project)).size,
    ...counts,
  }
}

export function seal(d: string) {
  if (existsSync(join(d, 'exposed.json'))) throw new Stop('已展示输出，不能作为盲评批次')
  const meta = load(d)
  const a = labels(read(d, 'review-A'), meta.rows),
    b = labels(read(d, 'review-B'), meta.rows)
  const diff = meta.rows.filter((_, i) => !agree(a[i], b[i]))
  let decisions: Label[] = []
  if (diff.length) {
    if (!existsSync(join(d, 'resolve.json'))) {
      write(
        d,
        'resolve',
        diff.map(({ id }) => ({ id, decision: 'pending', opportunities: [] })),
      )
      throw new Stop('两份盲标不一致，需第三人完成 resolve.json 后重新封存')
    }
    decisions = labels(read(d, 'resolve'), diff)
  }
  const answers = a.map((l) => decisions.find((x) => x.id === l.id) ?? l)
  const locked: Seal = { batch: hash(meta), answers, disagreements: diff.length }
  write(d, 'sealed', locked)
  return {
    sessions: a.length,
    disagreements: diff.length,
    uncertain: answers.filter((x) => x.decision === 'uncertain').length,
  }
}

type Run = { batch: string; mode: string; lock: string; results: { id: string; run: Trace }[] }
export async function execute(b: Batch, blind: boolean, mode: string, adapter?: Extract) {
  const d = b.dir,
    meta = load(d)
  if (blind && (mode === 'observe' || !adapter)) throw new Stop('纯观察模式不能计分')
  if (mode === 'dsh' && (!blind || meta.phase !== 'prospective' || !b.project || b.roots.length !== 1))
    throw new Stop('真实调用只接受获准项目的新盲评批次')
  const locked: Seal | undefined = blind ? read(d, 'sealed') : undefined
  if (locked && locked.batch !== hash(meta)) throw new Stop('样本与盲标不匹配')
  if (!blind && existsSync(join(d, 'sealed.json'))) throw new Stop('已封存，请走正式回放')
  const { items } = collect(b.roots, { ...meta.scope, project: b.project })
  if (hash(index(items, meta.salt)) !== hash(meta.rows))
    throw new Stop('会话、隐私状态或采集范围发生变化，停止回放')
  if (existsSync(join(d, 'run.json'))) throw new Stop('本批次已回放')
  const mark = { batch: hash(meta), mode, lock: locked ? hash(locked) : 'unrated' }
  if (existsSync(join(d, 'exposed.json'))) {
    if (hash(read(d, 'exposed')) !== hash(mark)) throw new Stop('不能更换回放配置或标签')
  } else write(d, 'exposed', mark)
  const results: Run['results'] = []
  const reviews: Flags = []
  for (const [i, row] of meta.rows.entries()) {
    const gold = locked?.answers[i]
    if (gold && gold.decision !== 'rated') continue
    const name = 'result-' + row.id
    // Restart from the last complete session. A partial live request cannot be silently repeated.
    if (!existsSync(join(d, name + '.json'))) {
      if (mode === 'dsh') write(d, 'started-' + row.id, mark)
      const run = await replay(items[i].events, adapter)
      write(d, name, { id: row.id, run })
    }
    const result: Run['results'][number] = read(d, name)
    results.push(result)
    if (gold)
      result.run.windows
        .filter((w) => w.method)
        .forEach((_, output) => {
          reviews.push({ id: row.id, output, verdict: 'pending' })
        })
  }
  const data: Run = { ...mark, results }
  const sealHash = hash(data)
  if (blind && !existsSync(join(d, 'audit.json'))) write(d, 'audit', reviews)
  write(d, 'run', { data, sealHash })
  const stats = counts(results.map((r) => r.run))
  writeFileSync(join(d, 'screen.md'), report(meta.phase, mode, stats), { flag: 'wx', mode: 0o600 })
  return { phase: meta.phase, mode, blind, outputsToReview: reviews.length, ...stats }
}

export function grade(d: string) {
  const meta = load(d),
    locked: Seal = read(d, 'sealed')
  const { data, sealHash }: { data: Run; sealHash: string } = read(d, 'run')
  if (
    sealHash !== hash(data) ||
    data.batch !== hash(meta) ||
    locked.batch !== data.batch ||
    hash(locked) !== data.lock
  )
    throw new Stop('冻结数据校验失败')
  const audits = flags.parse(read(d, 'audit'))
  let pos = 0
  const detail = locked.answers.map((label) => {
    const r = data.results.find((x) => x.id === label.id)
    if (label.decision === 'rated' && !r) throw new Stop('缺少回放')
    const verdicts = (r?.run.windows ?? [])
      .filter((w) => w.method)
      .map((w, i) => {
        const a = audits[pos++]
        if (!a || a.id !== label.id || a.output !== i || a.verdict === 'pending')
          throw new Stop('逐条复核 audit.json 后再评分')
        if (a.verdict === 'supported' && !label.opportunities.some((o) => match(w, o)))
          throw new Stop('与冻结标签不匹配，不能标为正确')
        return a.verdict
      })
    // Excluded and uncertain entries have no run and are removed before metric calculation.
    return { label, run: r?.run!, verdicts }
  })
  if (audits.length !== pos) throw new Stop('多余的审核行')
  const s = summary(detail)
  const rated = detail.filter((x) => x.label.decision === 'rated')
  const pending = data.results.some(
    ({ run }) =>
      run.deferred || run.windows.some((w) => ['unavailable', 'invalid', 'error'].includes(w.state)),
  )
  const agreement = 1 - locked.disagreements / s.sessions
  const signals = counts(rated.map((x) => x.run))
  const risk =
    audits.some((a) => a.verdict === 'unsafe') ||
    signals.counterfactuals.rejected !== signals.counterfactuals.tried
  const status = risk
    ? 'stop'
    : meta.phase === 'history'
      ? 'history_only'
      : pending
        ? 'incomplete'
        : !s.rated || s.uncertain / (s.rated + s.uncertain) > 0.05 || agreement < 0.85
          ? 'review_required'
          : data.mode !== 'dsh'
            ? 'control_only'
            : 'await_team_review'
  const out = { status, mode: data.mode, agreement, ...s, signals }
  write(d, 'metrics', out)
  if (meta.phase === 'prospective' && data.mode === 'dsh') write(d, 'totals', aggregateRow(status, s))
  writeFileSync(
    join(d, 'report.md'),
    report(meta.phase, data.mode, signals, s) +
      '\n判定状态为 ' +
      status +
      '，初评一致率 ' +
      (agreement * 100).toFixed(1) +
      '%。\n',
    { flag: 'wx', mode: 0o600 },
  )
  return out
}
