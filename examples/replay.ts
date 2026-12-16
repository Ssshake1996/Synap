import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Personal } from '../src/client/local.js'
import type { Event, Extract, Input } from '../src/client/observe.js'
import { repairAnswer } from '../src/client/recovery.js'
import { methodSchema, render } from '../src/shared/method.js'

export type Fixture = {
  lang?: 'zh'
  id: string
  domain: string
  events: string[]
  private?: boolean
  interrupt?: boolean
}
export const fixtures: Fixture[] = JSON.parse(
  readFileSync(new URL('../fixtures/business.json', import.meta.url), 'utf8'),
)
export const content = (text: string) => [{ type: 'text', text }]
// Synthetic DSH events. No commands in a data file are executed.
export function events(f: Fixture): Event[] {
  const events: Event[] = []
  const fire = (type: string, data: object) => events.push({ type, data, seq: events.length })
  const zh = f.lang === 'zh'
  const key = (zh ? '合成测试对象-' : 'synthetic-object-') + f.id
  const wire = (obj: object) => {
    if (!zh) return JSON.stringify(obj)
    const labels: Record<string, string> = {
      id: '对象编号',
      expected: '预期值',
      actual: '实际值',
      value: '值',
      applied: '已应用',
    }
    return JSON.stringify(Object.fromEntries(Object.entries(obj).map(([k, v]) => [labels[k] ?? k, v])))
  }
  for (const [i, op] of f.events.entries()) {
    const turn = i + 1,
      step = 0,
      callId = 'sample-' + turn
    const test = f.domain === 'tests',
      other = op === 'other',
      ok = op !== 'bad'
    const id = key + (other && !test ? '-other' : ''),
      path = key + '.ts'
    const read = ['ok', 'bad', 'other', 'otherExpected', 'conflict', 'skip', 'zero'].includes(op)
    const name = read
      ? test
        ? 'shell'
        : 'read_' + f.domain
      : op === 'patch'
        ? 'apply_patch'
        : (op === 'rejected' ? 'invalidate' : op) + '_' + f.domain
    const expected = op === 'otherExpected' ? 2 : 1
    const args = read
      ? test
        ? { command: 'node --test', path }
        : { id, expected }
      : test
        ? { path }
        : { id, ...(op === 'set' ? { value: 1 } : {}) }
    const skip = op === 'skip'
    const result = read
      ? test
        ? op === 'zero'
          ? 'process completed'
          : [
              (ok ? 'ok' : 'not ok') +
                ' 1 - ' +
                (other ? 'another-target' : 'same-target') +
                (skip ? ' # SKIP' : ''),
              '# tests 1',
              '# pass ' + Number(ok && !skip),
              '# fail ' + Number(!ok),
              '# skipped ' + Number(skip),
              '# cancelled 0',
            ].join('\n')
        : wire({ id, actual: ok ? expected : 0, ...(op === 'conflict' ? { value: 0 } : {}) })
      : wire({ ...(test ? { path } : { id }), applied: op !== 'rejected' })
    fire('user/message', {
      source: { kind: 'user' },
      content: content(
        (f.private ? '#仅本地 ' : '') +
          (zh
            ? f.domain === 'cache'
              ? '更新后还是老数据，按相同条件检查缓存。'
              : '重新加载配置，按原判据独立回读。'
            : '按原判据检查' + f.domain),
      ),
    })
    fire('tool/call', { name, arguments: wire(args), turn, step, callId })
    fire('tool/result', {
      turn,
      step,
      ...(read && test ? { exitCode: ok ? 0 : 1 } : {}),
      message: { toolCallId: callId, isError: read && test && !ok, content: content(result) },
    })
    fire('turn/end', {
      reason: { kind: f.interrupt && i === f.events.length - 1 ? 'cancelled' : 'completed' },
    })
  }
  return events
}

// Deterministic adapter for CI only. It has no access to fixture IDs or the expected answers.
export const offline: Extract = async (input) => {
  if (input.mode !== 'recovery') return { op: 'none', evidence: [], method: null }
  const mutations = input.evidence.filter((o) => o.result.includes('applied')).map((o) => o.action[0])
  return repairAnswer(input, {
    op: input.previous ? 'revise' : 'propose',
    evidence: input.evidence.map((_, i) => i),
    recovery: { ineffective: mutations.length > 1 ? mutations[0] : null, correction: mutations.at(-1) },
  })
}
export async function replay(f: Fixture, extract: Extract = offline) {
  const local = new Personal(':memory:')
  const inputs: Input[] = []
  try {
    // This fixture represents a session that was already marked private on upgrade.
    if (f.private) local.protect('example')
    for (const e of events(f)) {
      local.ingest('example', e)
      if (e.type === 'turn/end')
        await local.drain(async (input, ...args) => {
          inputs.push(input)
          return extract(input, ...args)
        })
    }
    const cards = local
      .rows('SELECT card FROM issues WHERE card IS NOT NULL AND blocked=0')
      .map((r) => methodSchema.parse(JSON.parse(r.card)))
    return { inputs, cards, stats: local.panel().stats }
  } finally {
    local.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f = fixtures.find((x) => x.id === (process.argv[2] ?? 'stale-cache'))
  if (!f) throw Error('Unknown example. See fixtures/business.json')
  const result = await replay(f)
  console.log('Synthetic DSH replay / offline adapter · ' + f.id)
  console.log(result.cards.map(render).join('\n') || '没有满足验收条件的方法')
  console.log(JSON.stringify({ calls: result.inputs.length, queued: result.stats.sending }))
}
