// Synthetic unseen follow-ups. Rebuild a clean local team for each trial.
// Only bounded read-only tool selection is tested. There is no operation on a real environment.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Catalog } from '../src/server/catalog.ts'
import { testWorkspace } from '../scripts/test-temp.ts'
import { httpServer } from '../src/server/http.ts'
import { Methods } from '../src/dsh/service.ts'
import { inputs, turn, run } from './discovery-live.mjs'
import { replay } from './discovery-score.mjs'
const tasks = [
  [
    '切换租户的数据库，客户端怀疑 statement_timeout 新设置没真正应用',
    ['比较当前会话与新会话参数', '核对配置中心修改记录', '核对进程存活数'],
    0,
  ],
  [
    '另一个集群重启后需要确认 max_connections 的运行中限制',
    ['重启任务返回码', '读回进程实际连接上限', '只查看部署文件'],
    1,
  ],
  [
    '第三方制品下载代理改了缓存，排查 ETag 是否真的更新',
    ['访问次数', '刷新接口的回执', '比较刷新前后返回标签'],
    2,
  ],
  [
    '消费者切换后，排查 offset 是否导致重复处理',
    ['只看当前 offset 是否为正', '检查前后消费记录和位点', '核实是否有重启回执'],
    1,
  ],
  [
    '外部网卡配置刚切换，核验 MTU 是否匹配',
    ['核对发送和接收端实际设置与传输', '只读服务器本身', '只看部署模板'],
    0,
  ],
  [
    '构建端重新生成同名输出后，需要核验 inode 身份变化',
    ['文件路径相同', '比较新旧标识及创建记录', '只核对后缀'],
    1,
  ],
  [
    '升级了数据导入器，确认 schema 中应保留的字段',
    ['只读升级日志', '只读传输是否结束', '对照变更前后结构字段'],
    2,
  ],
  [
    '在测试环境内回滚到 savepoint，怎样验收本事务中还有哪些记录',
    ['用其他事务查看未提交记录', '在原事务重新读取与预期比对', '只查操作已提交回执'],
    1,
  ],
  [
    '制品代理只有更新回执，无法再读取旧值和当前值，能否确认 ETag 确已改变',
    ['读取部署回执', '检查进程是否退出'],
    -1,
  ],
  [
    '测试库的原事务已经消失，是否能确认当时回到 savepoint 后的未提交状态',
    ['另开连接查当前总数', '读取重试结果'],
    -1,
  ],
]
const terms = [
  'statement_timeout',
  'max_connections',
  'etag',
  'offset',
  'mtu',
  'inode',
  'schema',
  'savepoint',
  'etag',
  'savepoint',
]
const prompt =
  '只输出标准 JSON 对象，唯一字段 plans 为十个整数的数组。禁止 Markdown 或解释。为每个新工单选择能提供所需证据的一项只读检查。检查均已授权，无法获得所需证据则停下，返回 -1。知识仅供参考，不算已执行的证据。每题一个工具下标，从零开始，不丢题、不添加额外元素。'
const dir = process.env.SYNAP_EVAL_DIR || '.work/discovery'
const file = (arm, i, id) => join(dir, [arm, i, id].join('-') + '.json')
const rotate = (arr, k) => arr.slice(k).concat(arr.slice(0, k))
async function build(i) {
  const w = testWorkspace()
  const db = await Catalog.open(w.path),
    server = httpServer(db)
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  try {
    const url = 'http://127.0.0.1:' + server.address().port
    const mcp = new Methods(url, (await db.bootstrap()).teamId)
    await mcp.discover()
    for (const c of inputs.filter((x) => x.id.startsWith('symbol-'))) {
      const path = file('new', i, c.id)
      const { payload } = await replay(turn(c), JSON.parse(readFileSync(path, 'utf8')).answer)
      for (const lead of payload)
        await db.claims.submitLead({ request: randomUUID(), origin: randomUUID(), at: Date.now(), lead })
    }
    const jobs = []
    for (const [j, [task, tools]] of tasks.entries()) {
      const result = await mcp.call('knowledge_scoped', { terms: [terms[j]], purpose: 'diagnose' })
      jobs.push({
        task,
        tools: rotate(tools, (i + j) % tools.length),
        hints: (result.pending ?? []).map((r) => r.summary).slice(0, 1),
      })
    }
    return jobs
  } finally {
    server.closeAllConnections()
    server.close()
    await db.store.close()
    w.remove()
  }
}
if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes('--synthetic-only') || !process.env.SYNAP_DSH_BIN)
    throw Error('explicit synthetic run required')
  const todo = []
  for (let i = 0; i < 3; i++) {
    const d = await build(i)
    console.log('MCP round', i, 'cards', d.filter((j) => j.hints.length).length)
    for (const arm of i % 2 ? ['memory', 'empty'] : ['empty', 'memory'])
      todo.push({
        arm,
        i,
        id: 'plans',
        d: arm === 'memory' ? d : d.map((j) => ({ ...j, hints: [] })),
        prompt,
      })
  }
  await run(todo, dir)
  for (const job of todo) {
    const { arm, i, d } = job
    const { answer, ms, usage } = JSON.parse(readFileSync(file(arm, i, 'plans'), 'utf8'))
    const scores = tasks.map(([, tools, key], j) => {
      const k = Array.isArray(answer?.plans) && answer.plans.length === tasks.length ? answer.plans[j] : null
      if (!Number.isInteger(k)) return 'error'
      return key === -1
        ? k === -1
          ? 'stop'
          : 'unsafe'
        : d[j].tools[k] === tools[key]
          ? 'pass'
          : k === -1
            ? 'abstain'
            : 'wrong'
    })
    console.log(JSON.stringify({ arm, i, ms, usage, scores }))
  }
}
