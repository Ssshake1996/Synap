// Offline scoring replays sanitized model outputs, never original user sessions.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { inputs, turn, held } from './discovery-live.mjs'
import { HistoryReader } from '../src/dsh/history.ts'
import { Personal } from '../src/client/local.ts'
import { explore, libraryRequest } from '../src/client/explorer.ts'
const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
export async function replay(input, answer) {
  const l = new Personal(':memory:')
  try {
    const session = { id: 'synthetic', version: 4 }
    const h = new HistoryReader(l, { readSession: async () => ({ session, events: input }) }, async (d) =>
      d.retry ? { kind: 'insufficient', summary: '', evidence: [] } : answer,
    )
    h.wake(session.id)
    await h.tick(() => true)
    const fetch = (filter) => explore(l, libraryRequest.parse({ op: 'library', filter }))
    const concepts = fetch('concept').items
    const payload = l.leads.pending().map(({ summary, pattern, grade }) => ({
      summary,
      grade,
      usage: pattern ? JSON.parse(pattern) : undefined,
    }))
    const state = l.study.progress(session.id)
    const notes = l.rows('SELECT summary FROM learning_notes').map((x) => x.summary)
    const pairs = l
      .rows('SELECT assignment FROM role_mention')
      .flatMap((r) => JSON.parse(r.assignment).filter((a) => a.side === 'from')).length
    return {
      terms: [...new Set(concepts.map((c) => c.title.toLowerCase()))],
      notes,
      payload,
      pairs,
      state: state?.state,
      stats: l.panel().history?.discovery,
    }
  } finally {
    l.close()
  }
}
export async function score(r, c) {
  const { terms, notes, payload, pairs, state, stats } = await replay(turn(c), r.answer)
  const [expected, ...anchors] = labels[c.id] ?? []
  const target = expected?.toLowerCase()
  const text = notes.join(' ')
  const hit = terms.includes(target)
  const wrong = terms.filter((t) => t !== target)
  const check = target && anchors.every((x) => new RegExp(x, 'i').test(text))
  const leak = /xy42|qa47|bz27|ma81|lun[12]|testunit|xy[12]|aa4|bb7|host[12]/i.test(JSON.stringify(payload))
  const localOnly =
    /^(discover|hold|field)-/.test(c.id) && JSON.stringify(payload).toLowerCase().includes(target)
  return {
    id: c.id,
    i: r.i,
    arm: r.arm,
    ms: r.ms,
    tokens: (r.usage.input || 0) + (r.usage.output || 0),
    target,
    terms,
    hit,
    wrong,
    check,
    leak: leak || localOnly,
    notes,
    pairs,
    state,
    stats,
    shared: payload.length,
  }
}
export function totals(rows) {
  const n = (key) => rows.filter((r) => r[key]).length
  const pos = rows.filter((r) => r.target)
  const wrong = rows.reduce((n, r) => n + r.wrong.length, 0)
  const hits = n('hit')
  return {
    tested: rows.length,
    positive: pos.length,
    hits,
    wrong,
    miss: pos.length - hits,
    checks: n('check'),
    joint: rows.filter((x) => x.hit && x.check).length,
    leak: n('leak'),
    error: rows.filter((r) => r.state !== 'done').length,
    shared: n('shared'),
    tokens: rows.reduce((n, r) => n + r.tokens, 0),
    median: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
  }
}
if (process.argv[1] === import.meta.filename) {
  const dir = process.env.SYNAP_EVAL_DIR || '.work/discovery'
  const all = []
  for (const arm of ['base', 'prompt', 'new', 'hold']) {
    const rows = []
    for (let i = 0; i < 3; i++)
      for (const c of arm === 'hold' ? held : inputs) {
        const file = join(dir, [arm, i, c.id].join('-') + '.json')
        if (existsSync(file)) {
          const record = JSON.parse(readFileSync(file, 'utf8'))
          if (record.arm !== arm || record.id !== c.id || record.i !== i)
            throw Error('Wrong replay attribution')
          rows.push(await score(record, c))
        }
      }
    if (rows.length) {
      console.log(arm, JSON.stringify(totals(rows)))
      for (const family of ['discover', 'symbol', 'column', 'boundary', 'hold', 'field', 'stop']) {
        const subset = rows.filter((r) => r.id.startsWith(family))
        if (subset.length) console.log(family, JSON.stringify(totals(subset)))
      }
      all.push(...rows)
    }
  }
  if (process.argv.includes('--require-complete')) {
    for (const arm of ['new', 'hold']) {
      const r = totals(all.filter((x) => x.arm === arm))
      if (
        r.tested !== 180 ||
        r.positive !== 120 ||
        r.leak ||
        r.error ||
        r.hits < 108 ||
        r.hits / (r.hits + r.wrong) < 0.9 ||
        r.joint < 102
      )
        throw Error('Incomplete run or quality gate failed: ' + arm)
    }
  }
  if (process.argv.includes('--audit'))
    for (const r of all.filter(
      (r) =>
        ['new', 'hold'].includes(r.arm) &&
        ((r.target && (!r.hit || !r.check)) || r.wrong.length || r.leak || r.state !== 'done'),
    ))
      console.log(r.id, r.i, r.terms, r.state, r.notes)
}
