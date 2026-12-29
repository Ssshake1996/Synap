# RC9 概念误提、漏提与纠错验收

## 发现和改动

同一个 DSH 模型在 RC8 上单独收到“邮件在哪里”，这一次没有入库。把它和“刷新列表后核对实际收件数”放在同一轮，整个问题进入了概念视图。复查发现，端侧把能独立分段的问句压成了一个匿名位置，提示又把该位置称作陌生名词。模型只需把它跟任意一个核验步骤关联，整句就会出现在列表和图谱里。与此同时，复合名词里出现多个常用词会使候选被拆掉。这个实验复现了一条可能路径，没读取现场那台电脑的会话。

本次在遮蔽前检查语法边界，保留引用、复合、重复和字段位置，交给模型结合操作与核验选择术语。纯位置询问没有操作证据，即便答案附带虚构的用法或摘要也停止。共享定义经客户端和服务端分别核对。历史记录重新判定与补提详见[架构](../ARCHITECTURE.md)和[部署指南](../DEPLOY.zh-CN.md)。

## 三轮实测

使用已配置的 DSH 默认模型 `gpt-6.1-sol`，单次输出上限 1,300 Token。对象为公开合成场景、独立的内存 SQLite 和模拟工具表格。计量首个返回的答案经过产品端校验后，个人概念列表实际能读到的名称。重复三次属于重复测量。同一题的模型首答离线重放时不给第二次修复机会，不使用成员会话、生产服务或个人库。

| 组别 | 期望词命中 | 漏提 | 误提概念的反例 | 反例保留其他记录 | 中位模型耗时 | 总 Token |
|---|---:|---:|---:|---:|---:|---:|
| RC8 针对性题，一轮 | 14/16 | 2 | 12/24 | 14 | 9.57 秒 | 53,095 |
| RC9 同题三轮 | 48/48 | 0 | 0/72 | 26 | 8.29 秒 | 138,800 |
| RC9 另写的新题三轮 | 36/36 | 0 | 0/36 | 13 | 9.37 秒 | 84,141 |
| RC9 上版回归题三轮 | 120/120 | 0 | 0/60 | 0 | 9.70 秒 | 216,819 |

- 针对性题覆盖询问位置、命令、礼貌语、陈述、实例、术语与问句混用、复合名词和字段。反例中一部分故意保留真正的操作，例如核对条数和读回版本。记录用法以后不确认成功。单纯问位置的样例不应生成用法、摘要或概念。
- 第二组在提示确定后另写，包含 12 个新正例和 12 个新反例。保留了 WhereGate、WhoLane 和 where_flag 之类的标识边界。相同的模型和规则在同类人工样例上的成绩不能外推为真实团队误提率。
- [RC8 回归基线](DISCOVERY.md)为 89/90 个陌生词、28/30 个仅来自工具列的字段、112/120 次同时命中词和三组核验关键词。这次为 90/90、30/30 和 116/120。词名按忽略大小写的完全匹配计数，操作要点按每组至少一个命中。未同时命中要点的四次是 hold-21 第一轮、hold-05 第二轮、field-09 第一轮、field-03 第二轮。前两项省略了部分条件，后两项省略重试。顺序和否定仍需独立语义检查。
- 早期过度保守的提示会让模型省掉词名。前 11 个已返回正例里 7 个未命中，暂停该方案并重新跑完整三轮。另一次只问参数位置却生成设置参数的用法，补齐了用法与摘要的证据检查，用原始模型首答重放并加了回归测试。
- 回归题参与了输入改进。初始输入将“改变”“丢失”遮成对象，织帧图前两次弃答。先补充通用状态变化词，后补充停止、终止等控制词。依据提示和输入的逐题摘要比较，先重跑 4 题三轮，再重跑 3 题三轮，含一次重叠。使用最终输入对应的首答，不按得分择优。最终织帧图及写入记录变化时停止核验均三轮保留。新题和回归题各有一次调用失败，分别补齐缺失答案。表中开销只计列入的最终首答，未计试验和失败请求。
- [逐题数据](concept-results.csv)共 412 行，含旧版 40 行。模型可能错误理解一次性任务，也可能漏掉没有边界提示的陌生词。未见预置泄漏标记不代表零风险。未衡量真实项目独立完成率或提速。

## 复现

[针对性题](concept-cases.json)　[新增题](concept-held.json)　[上版回归题](discovery-held.json)　[标签](expected.json)　[离线测试](../tests/concept-quality.test.ts)

```powershell
. .\scripts\project-env.ps1
node --import tsx --test tests/concept-quality.test.ts tests/discovery.test.ts
npm run accept
```

真实模型评测需显式选择。将 SYNAP_DSH_BIN 设为已安装的 DSH 入口 lib/bin.js。固定输入时相同目录只补缺失答案，更改模型、提示或输入后使用新目录。总计 372 次首答请求，输出仅保存在忽略目录。

```powershell
$env:SYNAP_EVAL_DIR = Join-Path $PWD '.work/concept-trial'
npm run eval:concepts -- --synthetic-only
npm run eval:concepts -- --synthetic-only --challenge
npm run eval:discover -- --synthetic-only --held
npm run eval:concepts:score -- --require-complete
npm run eval:concepts:score -- --challenge --require-complete
npm run eval:concepts:score -- --retention --require-complete
```

用独立的 RC8 源码副本重跑旧版时，复制 evals/concept-live.mjs、concept-score.mjs、两份 concept 题库和 expected.json。另设输出目录，执行 `node --import tsx/esm evals/concept-live.mjs --synthetic-only --baseline` 及 `node --import tsx/esm evals/concept-score.mjs --baseline --require-complete`。评分和题目分开，标签不进入模型请求。

验收要求所有轮次齐全，两个新增组分别至少命中 44/48、33/36，且各轮至少 14/16、10/12，反例不生成概念，纯位置询问不编造操作。上版回归分别核对词名、字段和操作要点，不低于上版已测计数。测试支持发现回退，无法提供统计学上的等效保证。
