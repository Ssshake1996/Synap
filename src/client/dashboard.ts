import { foldChinese } from '../shared/language.js'
import type { Personal } from './local.js'
import { realTopic } from './recovery.js'
import { problems } from '../shared/method.js'

// UI-only journal. Never persist model replies, raw errors, tool arguments or fact text here.
const kinds = {
  created: 'stored',
  revised: 'stored',
  rechecked: 'stored',
  insufficient: 'skipped',
  noMethod: 'skipped',
  supported: 'skipped',
  banned: 'skipped',
  unchanged: 'duplicate',
  exists: 'duplicate',
  pending: 'pushed',
  hold: 'pushed',
  published: 'pushed',
  merged: 'pushed',
  rejected: 'attention',
  stale: 'attention',
  withdrawn: 'attention',
  invalid: 'attention',
  retryModel: 'attention',
  retryEvidence: 'attention',
  retryStorage: 'attention',
  syncUnavailable: 'attention',
  wrongLibrary: 'attention',
} as const
export type Reason = keyof typeof kinds
export function record(l: Personal, reason: Reason, session?: string, issue?: string) {
  if (!Object.hasOwn(kinds, reason) || l.value('private') === '1' || (session && l.privateMode(session)))
    return
  const topic = issue ? realTopic(issue) : null
  l.run(
    'INSERT INTO activity(library,s,topic,reason,at) VALUES(?,?,?,?,?)',
    l.library,
    session ?? null,
    topic && Object.hasOwn(problems, topic) ? topic : null,
    reason,
    Date.now(),
  )
}
export function feedback(l: Personal, request: string, next: string) {
  const prev = l.get("SELECT s,topic,state FROM outbox WHERE request=? AND kind='proposal'", request)
  if (prev && prev.state !== next && Object.hasOwn(kinds, next)) record(l, next as Reason, prev.s, prev.topic)
}
export function recent(l: Personal) {
  return l
    .rows('SELECT n,topic,reason,at FROM activity WHERE library=? ORDER BY n DESC LIMIT 200', l.library)
    .map(({ n, topic, reason, at }) => ({
      n,
      at,
      kind: kinds[reason as Reason],
      reason,
      title: topic ? problems[topic as keyof typeof problems] : null,
    }))
}
export const factGroups = ['all', 'network', 'location', 'software', 'device', 'environment'] as const
export function groupFact(value: string) {
  value = foldChinese(value)
  if (/端口|网络|协议|代理|域名|网关|地址|\b(?:ip|port|proxy|url|dns|https?)\b/i.test(value)) return 'network'
  if (/路径|目录|文件夹|盘符|[a-z]:[\\/]|\b(?:dir|path|folder|directory)\b/i.test(value)) return 'location'
  if (/版本|操作系统|软件|运行时|系统|\b(?:version|windows|macos|linux|android|ubuntu)\b/i.test(value))
    return 'software'
  if (/设备|机器|内存|处理器|显卡|磁盘|\b(?:cpu|ram|gpu|device|model)\b/i.test(value)) return 'device'
  return 'environment'
}
export function factPage(l: Personal, q: string, group: (typeof factGroups)[number], page: number) {
  const size = 8
  const where =
    " FROM facts WHERE instr(synap_fold(value), synap_fold(?))>0 AND (?='all' OR synap_group(value)=?)"
  const params = [q.trim(), group, group]
  const total = l.get('SELECT count(*) n' + where, ...params).n
  const current = Math.max(0, Math.min(page, Math.ceil(total / size) - 1))
  const items = l.rows(
    'SELECT rowid AS n,value,observed,synap_group(value) AS category' +
      where +
      ' ORDER BY observed DESC,rowid DESC LIMIT ? OFFSET ?',
    ...params,
    size,
    current * size,
  )
  return { items, total, page: current, size }
}
