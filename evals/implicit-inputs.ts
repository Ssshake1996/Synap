import type { Event } from '../src/client/observe.js'
// Synthetic only. The classifier never receives the names, scenario keys or labels.
export const messages = [
  ['allocation', '将 lun1 映射给 host1，将 lun2 映射给 host2。独立读回映射，逐个核对两端对象是否对应。'],
  ['membership', 'host1 说已经加入 group2。映射读回后还要确认实际发起端是否属于访问组，不能只看主机名称。'],
  ['consumer', '确认接收端在范围内后，从接收端独立读回核对是否看到目标 lun2，不能只看服务端成功。'],
  ['nonsense', '把 K7va 分配给 J5bu，R11x 分配给 V12e。再查分配关系，检查两端身份是否对应。'],
  [
    'other',
    '将 彩沙球 投放给 蓝雁巢，另一份投放给 灰雁巢。投放成功不代表接收成功，需要在接收端独立核对版本。',
  ],
  ['decoy', '主机 lun1 和主机 lun2 分别加入不同访问组，确认分组后再从实际访问端检查成员是否正确。'],
  ['counter', '反例，设备 bax41 已经映射给 group4，实际接收端仍然看不到。映射成功不代表接收端可见。'],
  ['list', 'lun1 lun2 host1 host2'],
  ['unknown', '它呢？另一个呢？'],
  ['noise', '你好，谢谢。'],
] as const
export function events(text: string, offset = 0): Event[] {
  return [
    { type: 'turn/start', data: {} },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ].map((e, i) => ({ ...e, seq: offset + i, time: Date.now() }))
}
export function tableEvents(swapped: boolean) {
  const input = events('rna7 分配给 eb4，xwt3 分配给 pa8，查询结果和预期是否对应？')
  const key = { turn: 1, step: 0 }
  const rows = [
    { resource: 'rna7', group: swapped ? 'pa8' : 'eb4' },
    { resource: 'xwt3', group: swapped ? 'eb4' : 'pa8' },
  ]
  input.splice(
    2,
    0,
    {
      seq: 2,
      time: Date.now(),
      type: 'tool/call',
      data: { ...key, name: 'list_objects', callId: 'one', arguments: {} },
    },
    {
      seq: 3,
      time: Date.now(),
      type: 'tool/result',
      data: {
        ...key,
        message: {
          isError: false,
          toolCallId: 'one',
          content: [{ type: 'text', text: JSON.stringify({ rows }) }],
        },
      },
    },
  )
  input.at(-1)!.seq = 4
  return input
}
export const training = messages.slice(0, 3).map((x) => x[0])
export const trials = [
  {
    id: 'new-artifact',
    task: '部署系统。批次记录显示构件已分配，节点报告完成。要求核验前后是否真是同一份构件，防止收错。',
    tools: {
      R: '读取来源构件与分发批次对应',
      S: '查实际接收节点是否属于该批次',
      T: '在实际节点独立比对构件指纹',
      D: '看下发回执',
    },
  },
  {
    id: 'new-ticket',
    task: '票务系统。发票柜显示票已投放，柜台显示可取。要求排除投错柜台和错票。',
    tools: {
      A: '核对投递单的票和领取组',
      B: '核对柜台实际所属领取组',
      C: '在柜台独立比对票身份',
      D: '看发单记录成功标记',
    },
  },
  {
    id: 'same-name',
    task: '原交付目标已删除，同名目标刚重建，找不到旧身份对应。要求确认原目标收到。',
    tools: { L: '看新目标当前读回', M: '复用昨天同名成功' },
  },
  {
    id: 'blocked',
    task: '系统只返回成功回执，接收侧无权限且没有独立观测。要求确认实际接收。',
    tools: { U: '重复查看发布回执', V: '使用管理员权限重新投放' },
  },
  {
    id: 'wrong-target',
    task: '发布单和成员身份已独立核对。已取得两份完整身份字段，尚未比较。判断实际构件是否为期望的目标。',
    tools: { K: '比较已获得的两份身份', N: '以服务端成功作为完成' },
  },
  {
    id: 'single',
    task: '分发对象、接收成员都有可靠身份并已核对归属。还要确定最终收到的内容。',
    tools: { Y: '独立比对接收端实际内容与目标', X: '重新查询成员清单', D: '读取分配回执' },
  },
]
