import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { layer } from './results.js'
import type { Personal } from './local.js'
import { trial } from '../shared/plan.js'
const target = z.strictObject({ id: z.uuid(), revision: z.int().positive() })
type Sample = { ok: boolean; targets: string; failed: string; seq: number }
type Pending = {
  id: string
  revision: number
  until: number
  ticket: string
  s?: string
  records: Sample[]
  verdict?: 'supports' | 'refutes' | 'inconclusive'
}
function pending(l: Personal): Pending | undefined {
  const r = l.value('trial')
  if (!r || l.value('private') === '1') return
  const t = JSON.parse(r)
  if (t.until > Date.now() && (!t.s || !l.privateMode(t.s))) return t
}
export function trialState(l: Personal) {
  const t = pending(l)
  return t
    ? {
        id: t.id,
        revision: t.revision,
        marker: t.verdict ? '' : '#synap-' + t.ticket + '-' + 'ABAB'[t.records.length],
        count: t.records.length,
        until: t.until,
        results: t.records.map((row) => row.ok),
        verdict: t.verdict,
      }
    : null
}
export function authorize(l: Personal, ref: unknown) {
  if (l.value('private') === '1' || pending(l)) throw Error('unavailable')
  l.set(
    'trial',
    JSON.stringify({
      ...target.parse(ref),
      until: Date.now() + 7200000,
      ticket: randomUUID().slice(0, 8),
      records: [],
    }),
  )
}
export function sample(
  text: string,
  exit: unknown,
  error: string | undefined,
  seq: number,
): Sample | undefined {
  let local: Sample | undefined
  const signal = layer(text, error, exit, (targets, failed) => {
    local = { ok: false, targets, failed, seq }
  })
  if (local && signal?.family === 'tests' && ['passed', 'failed'].includes(signal.state))
    return { ...local, ok: signal.state === 'passed' }
}
export function capture(l: Personal, s: string, marker: string | undefined, row?: Sample) {
  const t = pending(l)
  if (
    !t ||
    !marker ||
    marker !== trialState(l)?.marker ||
    !l.belongs(s) ||
    l.privateMode(s) ||
    t.verdict ||
    (t.s && t.s !== s)
  )
    return
  if (!row || row.seq <= (t.records.at(-1)?.seq ?? -1)) return
  t.s = s
  if (t.records.some((r) => r.targets !== row.targets)) t.verdict = 'inconclusive'
  t.records.push(row)
  if (t.records.length === 4 && !t.verdict) {
    const [a, b, c, d] = t.records
    const same = !a.ok && !c.ok && a.failed === c.failed
    t.verdict = !same
      ? 'inconclusive'
      : b.ok && d.ok
        ? 'supports'
        : !b.ok && !d.ok && a.failed === b.failed && a.failed === d.failed
          ? 'refutes'
          : 'inconclusive'
  }
  l.set('trial', JSON.stringify(t))
}
export function consent(l: Personal, ref: unknown) {
  const t = pending(l),
    selected = target.parse(ref)
  if (
    !t?.s ||
    !t.verdict ||
    t.verdict === 'inconclusive' ||
    selected.id !== t.id ||
    selected.revision !== t.revision
  )
    throw Error('no matching trial')
  const payload = trial.parse({
    ...selected,
    verdict: t.verdict,
    installation: l.origin,
    protocol: 'paired-repeat-v1',
  })
  l.tx(() => {
    l.run(
      "INSERT INTO outbox(request,s,topic,hash,body,stamp,state,kind,created) VALUES(?,?,'tests',?,?,?,'queued','trial',?)",
      randomUUID(),
      t.s,
      t.id,
      JSON.stringify(payload),
      t.revision,
      Date.now(),
    )
    l.set('trial', '')
  })
}
