import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { Personal } from '../src/client/local.js'
import type { Extract } from '../src/client/observe.js'
import { methodSchema } from '../src/shared/method.js'
import type { Pattern } from '../src/shared/learning.js'

// Disposable verifier adapter. Only this example owns an isolated in-memory environment.
// No Synap tool can run a command or grant consent to perform a trial.
export function replayArm(arm: 'A' | 'B', guard = false) {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('CREATE TABLE state(k INT PRIMARY KEY,v INT)')
    const put = db.prepare(
      'INSERT INTO state VALUES(1,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v' +
        (guard ? ' WHERE excluded.v>state.v' : ''),
    )
    for (const n of arm === 'A' ? [1, 2] : [2, 1]) put.run(n)
    return db.prepare('SELECT v FROM state').get()!.v as number
  } finally {
    db.close()
  }
}
export function independentRead(measure: 'date' | 'count', arm: 'A' | 'B', guard = false): number {
  const db = new DatabaseSync(':memory:')
  try {
    if (measure === 'date') {
      const clock = arm === 'A' ? '2026-01-20 23:59:59' : '2026-01-21 00:00:01'
      const day = db.prepare("SELECT cast(strftime('%j',?) AS integer) AS day")
      return day.get(guard ? '2026-01-20 23:59:59' : clock)!.day as number
    }
    db.exec('CREATE TABLE effects(k INT' + (guard ? ' PRIMARY KEY' : '') + ')')
    const write = db.prepare('INSERT OR IGNORE INTO effects VALUES (1)')
    write.run()
    if (arm === 'B') write.run()
    return db.prepare('SELECT count(*) AS n FROM effects').get()!.n as number
  } finally {
    db.close()
  }
}
export const snapshot: Omit<Pattern, 'direction'> = {
  factor: 'arrival',
  measure: 'revision',
  scope: 'snapshot',
  unit: 'ordinal',
}
export function play(
  l: Personal,
  session: string,
  arms: string = 'ABAB',
  options: {
    dimensions?: Omit<Pattern, 'direction'>
    name?: string
    goal?: string
    guard?: boolean
    change?: (index: number, args: any, output: any) => void
    actual?: (arm: 'A' | 'B') => number | string | boolean
  } = {},
) {
  const emit = (type: string, data: unknown) =>
    l.ingest(
      session,
      { type, seq: (l.seq(session) ?? -1) + 1, data },
      { provider: 'synthetic', model: 'fixture' },
    )
  const content = (text: string) => [{ type: 'text', text }]
  emit('user/message', {
    source: { kind: 'user' },
    content: content(options.goal ?? 'Compare isolated arms. 验证差异'),
  })
  for (const [index, letter] of [...arms].entries()) {
    const arm = letter as 'A' | 'B'
    const args = {
      protocol: 'synap.paired/1',
      ...(options.dimensions ?? snapshot),
      arm,
      target: 'synthetic-object',
      fixture: 'local-fixture',
      criterion: 'local-read',
    }
    const output = {
      ...args,
      controlled: true,
      reset: true,
      independent: true,
      sampleId: randomUUID(),
      actual: options.actual ? options.actual(arm) : replayArm(arm, options.guard),
    }
    options.change?.(index, args, output)
    const callId = randomUUID()
    emit('tool/call', {
      turn: 1,
      step: index,
      callId,
      name: options.name ?? 'read_replica',
      arguments: JSON.stringify(args),
    })
    emit('tool/result', {
      turn: 1,
      step: index,
      message: { toolCallId: callId, isError: false, content: content(JSON.stringify(output)) },
    })
  }
  emit('turn/end', { reason: { kind: 'completed' } })
}
// A deterministic model stand-in, independent of labels. Production uses the DSH model.
export const paired: Extract = async (input) => {
  const c = input.evidence[0]?.comparison
  if (input.mode !== 'comparison' || !c) return { op: 'none', method: null, evidence: [] }
  const { arm, ...pattern } = c
  return { pattern, evidence: input.evidence.map((o, i) => i) }
}
export async function exercise(extract: Extract = paired) {
  const local = new Personal(':memory:')
  try {
    play(local, 'test')
    play(local, 'guarded', 'ABAB', { guard: true })
    await local.drain(extract)
    return local
      .rows('SELECT card FROM issues WHERE card IS NOT NULL AND blocked=0')
      .map((x) => methodSchema.parse(JSON.parse(x.card)))
  } finally {
    local.close()
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cards = await exercise()
  if (cards.length !== 1 || cards[0].pattern?.direction !== 'lower') throw Error('isolated comparison failed')
  console.log(JSON.stringify(cards, null, 2))
}
