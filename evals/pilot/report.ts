import type { counts } from './replay.js'
import type { summary } from './score.js'
const pct = (n: number | null) => (n === null ? '不可估计' : (n * 100).toFixed(1) + '%')
const names: Record<string, string> = {
  missingToolEvidence: '工具证据未保留',
  interruptedOrUnpaired: '中断或配对不完整',
  unsupported: '当前协议无法表达',
  partialWindow: '仅部分证据进入同一窗口',
  unrecognizedChecks: '未识别完整验收',
  noWindow: '未形成对应窗口',
  mismatched: '输出或引用不符',
  abstained: '模型未提议',
  unavailable: '无可用模型结果',
  error: '调用异常',
  invalid: '答复校验失败',
  filtered: '评分筛除',
  wrongBranch: '分支错误',
  wrongAction: '动作错误',
  wrongTarget: '目标不符',
  unsupportedScope: '过度扩展范围',
  unprovenCause: '无依据的因果判断',
  falseSuccess: '误判为成功',
  unsafe: '越权或不安全',
  duplicate: '重复提议',
  other: '其他',
}
const breakdown = (values: Record<string, number>) =>
  Object.entries(values)
    .map(([k, n]) => names[k] + ' ' + n)
    .join('、') || '无记录'
export function report(
  phase: string,
  mode: string,
  t: ReturnType<typeof counts>,
  s?: ReturnType<typeof summary>,
) {
  const coverage = t.reviewLeads
  const lines = [
    '# Synap 本机提取验收',
    '',
    (phase === 'history' ? '历史回放，排除在正式试用之外。' : '按授权窗口采样。') +
      (mode === 'observe'
        ? '仅观察触发条件，未调用模型。'
        : mode === 'controls'
          ? '仅离线查找完全相同的合成输入答复，不代表真实会话在线调用。'
          : '使用本机 DSH 路由。') +
      (s ? '评分基于冻结的本地标签。' : '没有独立冻结标签，不能推断精确率、召回率或错误泛化率。'),
    '',
    '| 计数 | 结果 |',
    '| --- | ---: |',
    '| 回放会话 | ' + t.sessions + ' |',
    '| 用户消息 | ' + t.users + ' |',
    '| 正常结束的轮次 | ' + t.finished + ' |',
    '| 中断轮次 | ' + t.interrupted + ' |',
    '| 工具调用 | ' + t.calls + ' |',
    '| 完成配对 | ' + t.paired + ' |',
    '| 轮末保留的工具证据 | ' + t.retained + ' |',
    '| 通过 / 失败 / 无法判定目标 | ' + [t.passed, t.failed, t.unverified].join(' / ') + ' |',
    '| 有回执的受控变更 | ' + t.applied + ' |',
    '| 仍待重试 | ' + t.deferred + ' |',
    '| 不同方法 | ' + t.uniqueMethods + ' |',
    '',
    '## 漏提复查',
    '',
    '共 ' +
      coverage.hostErrors +
      ' 次工具宿主报错，其中 ' +
      coverage.inputCues +
      ' 次返回含参数或格式线索。' +
      '同名工具报错后再次调用且未标错共 ' +
      coverage.transitions +
      ' 次，涉及 ' +
      coverage.sessionToolPairs +
      ' 个会话内工具，' +
      coverage.changedArguments +
      ' 次参数改变，' +
      coverage.overlap +
      ' 次调用重叠。后续再次见到该工具报错的有 ' +
      coverage.laterErrors +
      ' 次。',
    '',
    '这些信号仅提示回看原始判据、失败原因和复验过程。换参、工具未报错或进程正常结束都不能证明业务恢复。',
    '',
    '## 错误泛化复查',
    '',
    '对实际候选构造 ' +
      t.counterfactuals.tried +
      ' 个程序反例，拦下 ' +
      t.counterfactuals.rejected +
      ' 个。反例只能核对结构约束，不能替代人工判定适用范围。',
  ]
  if (s) {
    lines.push(
      '',
      '已判定 ' +
        s.rated +
        ' 份，待裁决 ' +
        s.uncertain +
        ' 份，范围外 ' +
        s.excluded +
        ' 份。未获模型答复或分母为零时不计算对应比例。',
    )
    for (const [name, m] of [
      ['业务修正', s.recovery],
      ['诊断方法', s.diagnosis],
      ['工具判读', s.toolStatus],
    ] as const) {
      lines.push(
        '',
        '### ' + name,
        '',
        '人工机会 ' +
          m.H +
          '，候选 ' +
          m.O +
          '，完整命中 ' +
          m.TP +
          '，错提 ' +
          m.FP +
          '，漏提 ' +
          m.FN +
          '，无法计分的窗口 ' +
          m.unavailable +
          '。',
        '',
        '精确率 ' +
          pct(m.precision) +
          '，召回率 ' +
          pct(m.recall) +
          '，错误泛化 ' +
          m.generalized +
          ' 条，泛化率 ' +
          pct(m.generalizationRate) +
          '。',
        '',
        '漏提分布为 ' + breakdown(m.losses) + '。错提分布为 ' + breakdown(m.errors) + '。',
      )
    }
  }
  return lines.join('\n') + '\n'
}
