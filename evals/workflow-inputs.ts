// Inert tool transcripts only. No command is executed by this fixture.
import type { Event } from '../src/client/observe.js'
export type DemoCall = [string, Record<string, unknown>, unknown, number?]
export function turn(goal: string, calls: DemoCall[], n = 1, start = 0): Event[] {
  const result: Event[] = []
  const push = (type: string, data: unknown) =>
    result.push({ seq: start + result.length, time: 1700000000000 + start + result.length, type, data })
  push('turn/start', { turn: n })
  push('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: goal }] })
  for (const [step, [name, args, raw, exit = 0]] of calls.entries()) {
    const callId = 'fixture-' + n + '-' + step
    push('tool/call', { turn: n, step, callId, name, arguments: args })
    const answer =
      name === 'exec_command'
        ? { status: 'completed', exitCode: exit, stdout: JSON.stringify(raw), stderr: '' }
        : raw
    push('tool/result', {
      turn: n,
      step,
      message: {
        isError: !!exit,
        toolCallId: callId,
        content: [{ type: 'text', text: JSON.stringify(answer) }],
      },
    })
  }
  push('turn/end', { turn: n, reason: { kind: 'completed' } })
  return result
}
export function pipeline(mode = 'same', native = false): DemoCall[] {
  const bundle = mode === 'wire' ? 'bk998' : 'bk714'
  const rows: DemoCall[] = [
    ['list_lanes', { region: 'ab42' }, { lane_id: 'la327', quota: 30 }],
    ['create_bundle', { lane_id: 'la327', size: 20 }, { bundle_id: 'bk714', stamp: 'st339' }],
    ['create_delivery', { bundle_id: bundle, queue: 'rq519' }, { ticket_id: 'tk682' }],
    ['list_delivery', { ticket_id: 'tk682' }, { bundle_id: bundle, queue: 'rq519' }],
    ['update_consumer', { target: 'co723' }, { ready: true }],
    ['list_receipts', { target: 'co723' }, { stamp: mode === 'different' ? 'st059' : 'st339' }],
  ]
  if (mode === 'order') [rows[3], rows[4]] = [rows[4], rows[3]]
  if (mode === 'missing') rows.pop()
  if (mode === 'error') rows[2][3] = 1
  if (native) return rows.map(([name, args, body, code]) => [name, args, { rows: [body] }, code])
  return rows.map(([name, args, body, code]) => [
    'exec_command',
    {
      command:
        'quartz ' +
        name.split('_').reverse().join(' ') +
        ' ' +
        Object.entries(args)
          .map(([k, v]) => '--' + k.replaceAll('_', '-') + ' ' + v)
          .join(' '),
    },
    body,
    code,
  ])
}
export const goal = '配置一个交付任务，先查询，再创建交付资源，独立读回核对版本戳。与创建时不一致就停止交付。'
