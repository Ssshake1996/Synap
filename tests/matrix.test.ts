// Six groups, each with four positive and four negative checks. Input is structured
// except for formal SQL/CLI grammars. Model language quality is evaluated separately.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Personal } from '../src/client/local.js'
import { operation } from '../src/client/comparison.js'
import { contextArgs } from './context.js'
import { decodeFrame, intents } from '../src/client/frame.js'
import { play, paired } from '../examples/open.js'
import { startCall, decodeResult } from '../src/client/tools.js'
import { methodSchema, comparisonMethod, fp } from '../src/shared/method.js'
import { snapshot } from '../examples/open.js'
import { compatible, type Pattern } from '../src/shared/learning.js'
function group(name: string, check: (n: number) => boolean | Promise<boolean>) {
  for (let n = 0; n < 8; n++)
    test(name + ' #' + (n + 1) + ' ' + (n < 4 ? 'accept' : 'stop'), async () =>
      assert.equal(await check(n), n < 4),
    )
}
group('Observation versus claim', (n) => {
  const when = ['waitFails', 'onlyGroup', 'timeout', 'mismatch'][n % 4]
  const role = n < 4 ? 'observed' : ['denied', 'quoted', 'hypothesis', 'retracted'][n - 4]
  const problem = ['order', 'order', 'slow', 'cache'][n % 4]
  const f = decodeFrame(
    contextArgs(
      problem === 'order'
        ? {
            testOrder: [
              {
                role,
                alone: 'pass',
                afterPredecessor: 'fail',
                equalWait: when === 'waitFails' ? 'fail' : 'pass',
              },
            ],
          }
        : { topics: [{ role, problem, result: when }] },
    ),
  )
  return !!f && intents(f)[0]?.when === when
})
group('Read, check and signal', (n) => {
  const rows = [
    ['postgresql', 'SHOW work_mem', 'pgShow'],
    ['postgresql', "SELECT pending_restart FROM pg_settings WHERE name = 'work_mem'", 'pgPending'],
    ['shell', 'nginx -t', 'nginxCheck'],
    ['shell', 'nginx -s reload', 'nginxReload'],
    ['postgresql', 'SHOW work_mem; SELECT pg_reload_conf()', 'pgShow'],
    ['postgresql', 'SELECT pg_reload_conf()', 'pgPending'],
    ['shell', 'nginx -t', 'nginxReload'],
    ['shell', 'echo nginx -s reload', 'nginxReload'],
  ]
  const [name, text, expected] = rows[n]
  const args = name === 'shell' ? { cmd: text } : { sql: text }
  const call = startCall(1, { name, arguments: args })
  const { o } = decodeResult(call, { message: { isError: false, content: [] }, exitCode: 0 }, 2)
  assert.equal(o.trace?.target, 'unverified')
  return operation(name, args) === expected
})
group('Contract before tool name', (n) => {
  const args = {
    protocol: 'synap.paired/1',
    arm: 'A',
    ...snapshot,
    target: 'object',
    criterion: 'cmp',
    fixture: 'f',
  }
  const name = ['probe', '独立读回', 'v_2_query', 'read_metric', 'shell', 'probe', 'probe', 'probe'][n]
  const result = {
    ...args,
    sampleId: 's',
    actual: 8,
    independent: true,
    reset: true,
    controlled: true,
    ...(n === 5 ? { cached: true } : n === 6 ? { target: 'other' } : {}),
  }
  return !!decodeResult(
    startCall(1, { name, arguments: args }),
    { message: { isError: n === 7, content: [{ type: 'text', text: JSON.stringify(result) }] } },
    2,
  ).o.binding?.reading
})
group('Scope and exact identity', (n) => {
  const p: Pattern = { ...snapshot, direction: 'lower' }
  const method = methodSchema.parse(comparisonMethod(p))
  const candidate = { ...method, preconditions: [...method.preconditions].reverse() }
  assert.equal(fp(method), fp(candidate))
  const keys = [
    { scope: 'snapshot' },
    { measure: 'revision' },
    { factor: 'arrival' },
    { direction: 'lower' },
    { scope: 'delta' },
    { measure: 'count' },
    { factor: 'age' },
    { direction: 'higher' },
  ] as const
  return compatible(keys[n], p)
})
group('Multi-turn controlled comparisons', async (n) => {
  const l = new Personal(':memory:')
  try {
    const [left, right] = [
      ['A', 'BAB'],
      ['AB', 'AB'],
      ['ABA', 'B'],
      ['ABAB', ''],
      ['AB', 'A'],
      ['AB', 'BA'],
      ['A', 'ABB'],
      ['AB', 'AB'],
    ][n]
    play(l, 's', left)
    if (right)
      play(l, 's', right, {
        change(i, args, out) {
          if (n === 7) out.actual = i === 0 ? 1 : 2
        },
      })
    await l.drain(paired)
    return l.panel().stats.personal === 1
  } finally {
    l.close()
  }
})
group('Receipt, authority and restart barriers', async (n) => {
  const l = new Personal(':memory:')
  try {
    if (n === 4) l.setAutoExtract(false)
    if (n === 5) l.protect('s')
    play(l, 's')
    if (n === 4) l.setAutoExtract(true)
    if (n === 0) l.setAutoExtract(false)
    if (n === 0) l.setAutoExtract(true)
    if (n === 1) l.register('s')
    if (n === 2) play(l, 'other', 'ABAB', { guard: true })
    if (n === 3) play(l, 's', 'ABAB')
    if (n === 6) play(l, 's', 'ABAB', { guard: true })
    await l.drain(
      n === 7
        ? async () => ({ pattern: { ...snapshot, direction: 'lower' }, evidence: [0, 1, 2, 2] })
        : paired,
    )
    return l.panel().stats.sending === 1
  } finally {
    l.close()
  }
})
