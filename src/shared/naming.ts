// The model only sees slots, not the masked surface. Keep grammatical evidence
// here so that turning a question into a single slot cannot license a new noun.
// Never segment Latin identifiers into substrings (e.g. WhereGate, where_flag).
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const lex = (s: string) =>
  Array.from(words.segment(s.normalize('NFKC').toLowerCase()), (p) => (p.isWordLike ? p.segment : '')).filter(
    Boolean,
  )
const group = (s: string) => new Set(s.split(' '))
const interrogative = group(
  '哪 哪个 哪些 哪儿 哪里 哪边 何处 为何 为啥 为什么 如何 怎么 怎样 怎么样 咋 谁 什么 啥 是啥 多少 几时 何时 多久 哪种 哪位 哪天 哪里找 where why who what when how which whose',
)
const particle = group('吗 嘛 呢 么 吗呀 吧 了吗 了没')
const request = group(
  '请 请问 请帮 帮 帮忙 麻烦 劳驾 谢谢 感谢 你好 请教 拜托 能否 可否 能不能 可以吗 有没有 能么 please thanks hello',
)
const imperative = group(
  '找 找到 查 查看 查找 寻找 看 打开 关闭 下载 上传 删除 安装 运行 执行 发送 新建 拉取 读取 修改 修复 清空 重启 重装 帮助 给 发个',
)
const modifier = group('一下 下 一下子 一遍 再次 看看 查查 试试')
const nominalHeads = group(
  '率 量 数 值 码 号 位 窗 窗口 点 策略 规则 表 标记 标识 参数 机制 模式 语义 状态 记录 日志 类型 请求 响应 任务 列表 队列 协议 接口 方法 对象 时间 周期 阈值 范围 条件 间隔 版本 端 组 层 级 列 字段 配置 文件 系统 单元 标准 结构 模型 空间 版本号 次数 格式 流程 路径 目录 上限 边界 检查点 计数器 方式 权限 位置',
)
export type NameForm = 'clause' | 'compound' | 'open'
// Only a terminal grammatical marker changes the role of a phrase. Inside
// a noun (e.g. 启动后延迟) or a schema label it supplies no such evidence.
const temporal = [
  '之前',
  '之后',
  '以前',
  '以后',
  '期间',
  '之际',
  '之时',
  '完成时',
  '完成后',
  '结束后',
  '发生时',
  '过程中',
]
const boundaryActions = group(
  '启动 重启 关机 开机 断电 上电 重连 运行 安装 部署 执行 保存 修改 更新 重载 切换 提交 构建 发布 登录 退出 回滚 恢复 拷贝 下载 下线 上线 写入 读取',
)
export function timeMarker(s: string) {
  const suffix = temporal.find((t) => s.length > t.length && s.endsWith(t))
  if (suffix) return suffix
  if (['前', '后', '时'].includes(s.slice(-1)) && boundaryActions.has(s.slice(0, -1))) return s.slice(-1)
}
function form(tokens: string[], field: boolean): NameForm {
  const first = tokens[0],
    last = tokens.at(-1)!
  if (!tokens.length || tokens.some((x) => interrogative.has(x)) || particle.has(last)) return 'clause'
  if (
    request.has(first) ||
    first === '我' ||
    first === '你' ||
    first === '帮我' ||
    first === '我们' ||
    first === '你们'
  )
    return 'clause'
  if (tokens.length > 1 && nominalHeads.has(last)) return 'compound'
  if (field) return 'open'
  const span = tokens.join('')
  if (timeMarker(span) || /[一二三四五六七八九两几某多每这那](?:个|台|份|组|套|次|条|项|种|批)$/u.test(span))
    return 'clause'
  if (
    tokens.some((t) => modifier.has(t)) ||
    first === '看一下' ||
    first === '查一下' ||
    first === '是否' ||
    first === '已经' ||
    first === '正在' ||
    last === '了'
  )
    return 'clause'
  if (imperative.has(first) && (tokens.length === 1 || last.length > 1 || tokens.length > 2)) return 'clause'
  return 'open'
}
export function nameForm(text: string, field = false): NameForm {
  return form(lex(text), field)
}
export function invalidDefinition(c: { kind: string; subject: string }) {
  return c.kind === 'definition' && nameForm(c.subject) === 'clause'
}
// Do not veto a whole turn just because a diagnostic step ends in a question.
// An isolated request for a name/location is no evidence of an operation.
const concrete = group(
  '读 读回 读取 回读 核对 比对 比较 对比 对照 确认 检验 检查 验证 验收 查询 记录 映射 复核 复查 重试 重载 更新 重启 重建 执行 读出 绑定 访问 统计 验 核实 分配 测试 切换 显示 重复 确保 观察 状态码 负一 负二 show check verify compare read readback inspect',
)
export function lookupOnly(text: string, goal: string[]) {
  if (goal.some((t) => concrete.has(t))) return false
  const tokens = lex(text.slice(0, 1200))
  return (
    (tokens.some((t) => interrogative.has(t)) || particle.has(tokens.at(-1)!)) &&
    !tokens.some((t) => concrete.has(t))
  )
}
