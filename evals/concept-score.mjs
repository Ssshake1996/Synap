// Replay first answers through HistoryReader, SQLite, explorer and outbox. Never consult labels in the adapter.
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cases as boundary, heldOut } from './concept-live.mjs'
import { turn, held } from './discovery-live.mjs'
import { replay } from './discovery-score.mjs'
const dir = process.env.SYNAP_EVAL_DIR
if (!dir) throw Error('Set SYNAP_EVAL_DIR')
const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
const baseline = process.argv.includes('--baseline')
const retention = process.argv.includes('--retention')
if (Number(retention) + Number(heldOut) + Number(baseline) > 1) throw Error('Choose one evaluation set')
const cases = retention ? held : boundary
const arm = retention ? 'hold' : heldOut ? 'blind' : baseline ? 'rc8' : 'rc9'
if (
  baseline &&
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version !== '1.2.0-rc.8'
)
  throw Error('Use RC8 for baseline replay')
const lines = [
  'arm,round,case,expected,hit,miss,extra_terms,false_positive,proposals,usage_or_notes,exposure,done,tokens,ms,check_hit',
]
const total = {
  positive: 0,
  negative: 0,
  hit: 0,
  miss: 0,
  falsePositive: 0,
  extraTerms: 0,
  exposure: 0,
  incomplete: 0,
  otherNotes: 0,
  joint: 0,
  fields: 0,
  inventedChecks: 0,
}
let failed = false
for (let i = 0; i < (baseline ? 1 : 3); i++) {
  const r = { ...Object.fromEntries(Object.keys(total).map((k) => [k, 0])) }
  for (const c of cases) {
    const f = join(dir, arm + '-' + i + '-' + c.id + '.json')
    if (!existsSync(f)) {
      r.incomplete++
      continue
    }
    const result = JSON.parse(readFileSync(f))
    if (result.arm !== arm || result.i !== i || result.id !== c.id) throw Error('Invalid attribution')
    const { terms, notes, state, payload } = await replay(turn(c), result.answer)
    const expected = labels[c.id]?.[0]?.toLowerCase()
    const checked =
      retention &&
      !!expected &&
      labels[c.id].slice(1).every((word) => new RegExp(word, 'i').test(notes.join(' ')))
    const hit = Number(!!expected && terms.includes(expected)),
      miss = Number(!!expected && !hit)
    const extra = terms.filter((t) => t !== expected).length,
      fp = Number(!expected && extra > 0)
    const exposure = Number(
      (!!expected &&
        !['work_mem', 'lun'].includes(expected) &&
        JSON.stringify(payload).toLowerCase().includes(expected)) ||
        /lun1|host1|xy42|qa47|bz27|ma81|fluxbell|邮件在哪里/i.test(JSON.stringify(payload)),
    )
    r[expected ? 'positive' : 'negative']++
    if (checked && hit) r.joint++
    if (c.field && hit) r.fields++
    if (['intent-01', 'intent-02', 'intent-23', 'intent-24', 'contrast-12'].includes(c.id) && notes.length)
      r.inventedChecks++
    r.hit += hit
    r.miss += miss
    r.falsePositive += fp
    r.extraTerms += extra
    r.exposure += exposure
    if (!expected && notes.length) r.otherNotes++
    if (state !== 'done') r.incomplete++
    if (fp || extra || miss || state !== 'done' || exposure) console.log(c.id, i + 1, terms, state)
    lines.push(
      [
        arm,
        i + 1,
        c.id,
        expected ?? '',
        hit,
        miss,
        extra,
        fp,
        result.answer?.concepts?.length ?? 0,
        notes.length,
        exposure,
        Number(state === 'done'),
        (result.usage.input ?? 0) + (result.usage.output ?? 0),
        result.ms,
        retention && expected ? Number(checked) : '',
      ].join(','),
    )
  }
  console.log(arm, i + 1, JSON.stringify(r))
  for (const key of Object.keys(total)) total[key] += r[key]
  failed ||=
    r.incomplete ||
    r.exposure ||
    r.positive !== (retention ? 40 : heldOut ? 12 : 16) ||
    r.negative !== (retention ? 20 : heldOut ? 12 : 24) ||
    (!baseline &&
      (r.inventedChecks || r.hit < (retention ? 36 : heldOut ? 10 : 14) || r.falsePositive || r.extraTerms))
}
console.log('total', JSON.stringify(total))
// The previous release measured 89/90 word hits and 28/30 field hits.
// Gate both separately so that recall for new terminology cannot be masked.
if (retention && (total.hit - total.fields < 89 || total.fields < 28 || total.joint < 112)) failed = true
if (!failed) writeFileSync(join(dir, arm + '-scores.csv'), lines.join('\n') + '\n')
if (process.argv.includes('--require-complete') && (failed || (!baseline && total.hit < (heldOut ? 33 : 44))))
  throw Error('Concept boundary gate failed')
