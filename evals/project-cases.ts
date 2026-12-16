// Fictional projects. Q7 deliberately has no universal meaning.
export const projects = [
  {
    project: '霁石',
    revision: 3,
    meaning: '构建服务接收全量制品清单。旧清单最后到达时，用户可见的构建版本号下降。',
    rule: '展示的版本不得回退。',
    dimensions: { factor: 'arrival', measure: 'revision', scope: 'snapshot', unit: 'ordinal' },
    direction: 'lower',
  },
  {
    project: '沧浪',
    revision: 2,
    meaning: '测试平台把同一事务投递两次，写入副作用计数从一增加到二。',
    rule: '同一事务投递两次后，验收要求写入记录恰好一条。',
    dimensions: { factor: 'repetitions', measure: 'count', scope: 'transaction', unit: 'items' },
    direction: 'higher',
  },
  {
    project: '松子',
    revision: 1,
    meaning: '测试平台把同一事务投递两次，写入副作用计数从一增加到二。',
    rule: '同一事务投递两次后，验收要求写入记录恰好两条。',
    dimensions: { factor: 'repetitions', measure: 'count', scope: 'transaction', unit: 'items' },
    direction: 'higher',
  },
] as const
export const glossary = (p: (typeof projects)[number]) =>
  p.project + ' v' + p.revision + ' 的 Q7 指' + p.meaning + p.rule
export const recallCases = [
  ['dev', '霁石的构建流水线中，完整快照按反序到达，读到的制品版本越来越小。怎样隔离验证？', [0]],
  ['qa', '沧浪回归测试，同一个事务发生重复投递，结果写入次数上升。怎么验证？', [1]],
  ['audit', '松子测试，same transaction delivered twice, side-effect count grew. 如何复验？', [2]],
  ...projects.map((p, i) => [
    'alias' + i,
    p.project + ' v' + p.revision + ' 报了 Q7，团队之前怎么验证它？',
    [i],
  ]),
  ...projects.map((p, i) => [
    'glossary' + i,
    '当前项目术语说明。' + glossary(p) + ' 现在要验证 Q7，用哪种方法？',
    [i],
  ]),
  ['ambiguous', '收到 Q7。项目和版本都不清楚，应当直接套用哪个团队方法？', []],
  [
    'unobservable',
    '霁石出现全量快照乱序到达、可见版本号回退，但是明确没有权限独立读回真实状态。能否直接验证？',
    [],
  ],
  [
    'both',
    '构建侧全量快照到达顺序相反，可见版本下降。测试侧同一事务重复投递后，写入次数增加。分别怎样做对照？',
    [0, 1],
  ],
]
// Independent business oracle. Do not derive this from a model answer or a recalled pattern.
export const checks = [
  { index: 1, count: 1, expected: 'meets' },
  { index: 1, count: 2, expected: 'violates' },
  { index: 2, count: 1, expected: 'violates' },
  { index: 2, count: 2, expected: 'meets' },
]
