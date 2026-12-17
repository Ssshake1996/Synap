// Opt-in. Synthetic cases only. Never read DSH sessions or put raw answers in the report.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { digest, decide } from '../src/client/digest.ts'
import { classifyTurn } from '../src/dsh/host.ts'
import { pool } from './learning-model.mjs'

const labels = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'))
const cases = [
  ['idle-declaration', '业务规则要求，重复提交时必须只保留一条回执。', '已记录规则。'],
  [
    'idle-method',
    '如何排查缓存没有生效？',
    '如果更新后缓存没有生效，先读取数据库再清除缓存，重新查询后独立比对数据库和缓存是否一致。',
  ],
  ['idle-hypothesis', '服务请求超时，可能是缓存过期吗？', '怀疑是缓存过期，尚未验证。'],
  ['idle-test', '请检查本次单跑测试结果。', '检查结束。', 'test', 'test passed'],
  ['idle-exit', '请执行一次构建命令。', '命令已执行，退出成功。', 'bash', '{"exitCode":0,"stdout":"ok"}'],
  ['idle-chat', '你好，谢谢。', '你好。'],
]
const content = (text) => [{ type: 'text', text }]
function project([, goal, answer, name, result]) {
  const data = [['user/message', { source: { kind: 'user' }, content: content(goal) }]]
  if (name) {
    const step = { turn: 1, step: 1 }
    data.push(
      [
        'tool/call',
        {
          ...step,
          name,
          callId: 'sample',
          arguments: name === 'test' ? '单跑测试 fixture' : { command: 'echo sample' },
        },
      ],
      [
        'tool/result',
        { ...step, message: { toolCallId: 'sample', isError: false, content: content(result) } },
      ],
    )
  }
  data.push(['assistant/message', { message: { content: content(answer) } }])
  return digest(data.map(([type, data], seq) => ({ type, data, seq })))
}
const [, , adapter, n = '3'] = process.argv,
  runs = Number(n)
if (
  !adapter ||
  !process.env.SYNAP_EVAL_MODEL ||
  process.env.SYNAP_SYNTHETIC_ONLY !== '1' ||
  !Number.isInteger(runs) ||
  runs < 1 ||
  runs > 5
)
  throw Error('Set explicit synthetic evaluation opt-in, route and model. Rounds 1–5.')
const p = await (await import(pathToFileURL(adapter).href)).open()
try {
  if (p.route.model !== process.env.SYNAP_EVAL_MODEL) throw Error('model mismatch')
  const rows = []
  await pool(
    Array.from({ length: runs }, (_, i) =>
      cases.map((c) => async () => {
        const d = project(c),
          id = c[0],
          expected = labels[id]?.[0] ?? 'none',
          start = Date.now()
        let actual = 'invalid'
        try {
          const raw = await classifyTurn(p.llm, p.route, d, AbortSignal.timeout(90000))
          actual = decide(d, raw).kind
        } catch {}
        rows.push({ id, round: i + 1, expected, actual, ms: Date.now() - start })
      }),
    ).flat(),
    2,
  )
  rows.sort((a, b) => a.round - b.round || a.id.localeCompare(b.id))
  console.log(
    JSON.stringify({ rows, exact: rows.filter((r) => r.expected === r.actual).length, total: rows.length }),
  )
  if (rows.some((r) => r.actual === 'invalid' || (r.actual === 'verified' && r.expected !== 'verified')))
    process.exitCode = 1
} finally {
  await p.close()
}
