// Only read disposable results. Expected order is checked against the inert
// source calls, not against model summaries or the extractor's output.
import { study } from './workflow-cases.mjs'
import { sharedProcedure } from '../src/shared/workflow.ts'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = process.env.SYNAP_EVAL_DIR
assert(dir, 'Set SYNAP_EVAL_DIR')
const get = (name) => JSON.parse(readFileSync(join(dir, name + '.json')))
const scores = []
const header = [
  'id',
  'round',
  'terms_ok',
  'trigger_kept',
  'steps',
  'order_ok',
  'links_expected',
  'links_found',
  'links_extra',
  'mismatches',
  'has_guard',
  'full_enqueued',
  'calls',
  'repairs',
  'tokens',
  'ms',
]
const concepts = { t2: 'LUN', t5: 'LUN', t6: '关机保护窗口', t7: '烁帧闩', t10: '烁帧闩' }
const time = new Set(['t1', 't2', 't3', 't4', 't5', 't7', 't8', 't9'])
const banned =
  /gg904|lv103|lv909|hh805|pp421|zz713|zz999|mp251|bk714|bk998|st339|st059|la327|rq519|co723|tk682/
const count = {}
function add(key, n = 1) {
  count[key] = (count[key] ?? 0) + n
}
for (let i = 1; i <= 3; i++)
  for (const [id, turns] of Object.entries(study)) {
    const name = join('samples', id + '-' + i)
    if (!existsSync(join(dir, name + '.json')) && process.argv.includes('--partial')) continue
    const r = get(name)
    assert.equal(r.state, 'done')
    assert.equal(r.step, turns.length)
    const terms = new Set(r.terms)
    const isTerm = /^t\d+$/.test(id)
    const termOk = Number(terms.size === (concepts[id] ? 1 : 0) && (!concepts[id] || terms.has(concepts[id])))
    if (isTerm) {
      add('termCases')
      add('termExact', termOk)
      if (!termOk) console.log('term review', id, i)
      if (time.has(id) || id === 't0') {
        add('temporalInputs')
        for (const t of terms) assert.equal(t, concepts[id], id)
      }
      if (['t6', 't7', 't10'].includes(id)) add('novel', termOk)
    }
    const trigger = turns[0][0].split('，')[0]
    const kept = time.has(id) && r.notes.some((n) => n.includes(trigger))
    if (time.has(id)) {
      add('triggers')
      add('kept', Number(kept))
    }
    const flows = r.items.filter((x) => x.flow)
    const f = flows[0]?.flow
    const calls = turns.flatMap((t) => t[1] ?? [])
    const full = calls.length === 6
    assert.equal(flows.length, Number(!!calls.length), name)
    assert.equal(f?.steps.length ?? 0, calls.length, name)
    const outgoing = r.payload.filter((x) => x.body?.workflow)
    for (const x of outgoing) assert(sharedProcedure.safeParse(x.body.workflow).success)
    const staged = outgoing.some((x) => x.body.workflow.steps.length === 6)
    assert.doesNotMatch(JSON.stringify([f, r.payload, ...r.calls.map((c) => c.d)]), banned)
    assert.doesNotMatch(JSON.stringify([r.payload, ...r.calls.map((c) => c.d)]), /demoarr|quartz|demohost/)
    const mismatch = f?.links.filter((e) => e.result === 'different').length ?? 0
    let correct = 0,
      targets = 0
    if (id === 'batch') assert.equal(f.steps[0].status, 'opaque')
    if (full || calls.length === 5) {
      const delivery = id.startsWith('delivery-') || ['bash', 'pwsh'].includes(id)
      const [first, second, third, echo, last] = delivery
        ? ['lane_id', 'bundle_id', 'ticket_id', 'queue', 'stamp']
        : ['pool_id', 'lun_id', 'map_id', 'group', 'wwid']
      const swapped = id === 'swapped' || id === 'delivery-order'
      const wrong = id === 'wrong' || id === 'delivery-different'
      const wire = id === 'misbound' || id === 'delivery-wire'
      if (wire || wrong || !full) assert.equal(outgoing.length, 0, name)
      const k = swapped ? 5 : 4
      const expected = [
        [1, 2, 'feed', first],
        [2, 3, 'feed', second, wire],
        [3, k, 'feed', third],
        [2, k, 'compare', second, wire],
        [3, k, 'echo', echo],
      ]
      if (!delivery) expected.push([3, k, 'compare', third])
      if (full) {
        expected.push(
          [2, 6, 'compare', last, wrong],
          [swapped ? 4 : 5, 6, 'repeat', delivery ? 'target' : 'host'],
        )
        if (!delivery) expected.push([swapped ? 4 : 5, 6, 'echo', 'host'])
      }
      for (const [a, b, kind, field, diff] of expected) {
        if (
          f.links.some(
            (e) =>
              e.from === a &&
              e.to === b &&
              e.kind === kind &&
              e.source === field &&
              e.target === field &&
              e.result === (diff ? 'different' : 'same'),
          )
        )
          correct++
      }
      targets = expected.length
      assert.equal(correct, targets, name)
      assert.equal(correct, f.links.length, name)
      assert.equal(mismatch, wire ? 2 : wrong ? 1 : 0, name)
      for (const [pos, [tool, args]] of calls.entries()) {
        const command = args.command
        const head = command?.split(' --')[0] ?? tool
        const step = f.steps[pos]
        assert.ok(step.template.startsWith(head), name + '-step-' + pos)
        assert.equal(step.turn, id === 'multi' ? 1 + Math.floor(pos / 2) : 1, name)
        const keys = command
          ? [...command.matchAll(/--([a-z-]+)/g)].map((m) => m[1].replaceAll('-', '_'))
          : Object.keys(args)
        assert.deepEqual(step.inputs, keys)
        assert(keys.every((k) => step.template.includes('{' + k + '}')))
      }
      if (full) {
        add('full')
        add('steps', calls.length)
        add('links', correct)
        add('core', 5)
        if (wire || wrong) add('mismatchCases')
        else {
          add('consistent')
          add('fullStaged', Number(staged))
        }
        add('withGuard', Number(!!f.stop.length))
        add('stopWord', Number([...f.checks, ...f.stop].some((n) => /停止|暂停|不得继续|禁止交付/.test(n))))
      } else add('incomplete')
    }
    const tokens = r.calls.reduce((a, c) => a + (c.usage ?? []).reduce((v, b) => v + b, 0), 0)
    const repairs = r.calls.filter((c) => c.kind === 'repair').length
    add('samples')
    add('calls', r.calls.length)
    add('repairs', repairs)
    add('tokens', tokens)
    const ms = r.calls.reduce((a, c) => a + c.ms, 0)
    scores.push([
      id,
      i,
      isTerm ? termOk : '',
      time.has(id) ? +kept : '',
      calls.length,
      1,
      targets,
      correct,
      (f?.links.length ?? 0) - correct,
      mismatch,
      +!!f?.stop.length,
      +staged,
      r.calls.length,
      repairs,
      tokens,
      ms,
    ])
  }
console.log('observations', count)
if (!process.argv.includes('--partial')) {
  assert.equal(count.samples, 87)
  assert.equal(count.novel, 9)
  assert.equal(count.full, 42)
  assert.equal(count.termExact, 33)
  assert.equal(count.kept, 24)
  writeFileSync(
    join(dir, 'workflow-results.csv'),
    [header, ...scores].map((row) => row.join(',')).join('\n') + '\n',
  )
}
