import { Catalog } from '../src/server/catalog.js'
import { randomUUID } from 'node:crypto'
import { Personal } from '../src/client/local.js'
import { join } from 'node:path'
const db = await Catalog.open('.work/qa-server')
const requestId = randomUUID()
await db.submit(
  {
    requestId,
    method: {
      problem: 'order',
      preconditions: ['serial', 'isolate', 'clock'],
      steps: ['single', 'group', 'reverse', 'wait'],
      branches: [
        { when: 'onlyGroup', then: 'shared' },
        { when: 'waitFails', then: 'timing' },
      ],
      verify: 'reproduce',
      stop: 'order',
    },
  },
  randomUUID(),
)
await db.decide(requestId, { decision: 'publish', target: null }, 'operator')
await db.store.close()
const p = new Personal(join('.work', 'qa-personal', 'personal.sqlite'))
p.ingest('qa-demo', {
  type: 'user/message',
  seq: 0,
  data: {
    source: { kind: 'user' },
    content: [{ type: 'text', text: '本机测试运行器默认并行执行（演示记录）' }],
  },
})
p.close()
