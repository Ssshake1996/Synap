import { resolve } from 'node:path'
import { sendLocal } from './control.js'
const [op = 'list', id, rev, from] = process.argv.slice(2)
const cmd =
  op === 'senses'
    ? { op, name: id }
    : op === 'effort' ||
        op === 'knowledge' ||
        op === 'suggest' ||
        op === 'decision' ||
        op === 'family' ||
        op === 'sense'
      ? { op, value: JSON.parse(id) }
      : op === 'inspect'
        ? { op, id }
        : op === 'list' || op === 'patrol' || op === 'stats' || op === 'agent'
          ? { op }
          : op === 'restore'
            ? { op, id, revision: Number(rev), from: Number(from) }
            : op === 'history'
              ? { op, id }
              : op === 'correct'
                ? { op, id, revision: Number(rev), method: JSON.parse(from) }
                : op === 'flag'
                  ? { op, id, revision: Number(rev), reason: from }
                  : { op, id, revision: Number(rev) }
console.log(
  JSON.stringify(await sendLocal(resolve(process.env.SYNAP_DATA || 'var', 'operator'), cmd), null, 2),
)
