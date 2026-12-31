import { randomUUID } from 'node:crypto'
import { saveDiscoveries } from '../src/client/concepts.js'
import type { Personal } from '../src/client/local.js'
import { canonicalClaim, claimKey } from '../src/shared/claims.js'

export function observeTerm(
  l: Personal,
  s: string,
  operation: string,
  condition = '切换后',
  name = '交接帧',
) {
  l.study.register(s, 0)
  const detail = { terms: [], operation, condition, verify: '核对实际值与预期一致' }
  saveDiscoveries(
    l,
    s,
    2,
    'synthetic',
    {
      concepts: [{ name, local: true, via: 'word', ref: 'K1' }],
      checks: [{ detail, refs: ['K1'], use: -1 }],
      proposed: 1,
      invalid: 0,
    },
    [],
    Date.now(),
  )
}

export function declareTerm(
  l: Personal,
  s: string,
  project: string,
  value: string,
  subject = '交接帧',
  related: string[] = [],
) {
  l.register(s)
  const c = canonicalClaim({
    project,
    version: '',
    kind: 'definition',
    subject,
    predicate: '表示',
    value,
    condition: '',
    related,
  })
  l.run(
    'INSERT INTO scope_queue(request,s,library,digest,body,at,state) VALUES(?,?,?,?,?,?,?)',
    randomUUID(),
    s,
    l.library,
    claimKey(c),
    JSON.stringify(c),
    Date.now(),
    'queued',
  )
}

export function conceptIndexFixture(l: Personal) {
  l.bind('first')
  observeTerm(l, 'one', '比较两次读回')
  observeTerm(l, 'two', '比较两次读回')
  observeTerm(l, 'three', '检查版本边界')
  observeTerm(l, 'four', '检查版本边界', '回滚后')
  declareTerm(l, 'five', '批处理', '批次交接标记', '交接帧', ['检查点'])
  declareTerm(l, 'six', '动画合成', '渲染任务的帧', '交接帧', ['分镜'])
  declareTerm(l, 'seven', '批处理', '批次交接标记', '交接帧', ['检查点'])
  declareTerm(l, 'checkpoint', '批处理', '最后一个成功批次', '检查点')
  declareTerm(l, 'story', '动画合成', '镜头编排顺序', '分镜')
}
