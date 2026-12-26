# 可重复的评测

[RC6 隐式概念、实例和跨项目组合对照](IMPLICIT.md)包含离线用例与可选的 DSH 模型运行方法。

[RC3 口语提取、两端回放、分散知识组合](CONVERSATIONS.md)给出公开合成题、评分口径和复跑命令。

RC3 前期的声明提取、条件传递、跨项目组合与服务端巡检对照见[公开合成题与真实模型复测](GROUNDING.md)。

[第一阶段本机采集和盲评](pilot/README.md) 支持 DSH 原生会话、分层评分、漏提排查与错误泛化复核。用 `npm run pilot -- demo` 执行纯合成演练，`npm run pack:pilot` 构建独立工具。真实成员数据不进入默认测试或发布包。

中文召回用 `node --import tsx --test tests/chinese.test.ts` 单独验证。[短句集](../fixtures/chinese.json) 约束主题、观察、条件和排除项。中文工具轨迹在业务回放中另算，跨语言等价方法必须保留同一指纹。用例均是针对已知问题设计的回归检查。

在根目录执行 `npm run eval`。输出 JSON 包含逐例结果、误提取、漏提取、模型请求窗口数、去重数和关系验证结果。任一断言失败或有待重试任务，流水线退出非零。

- [样本](../fixtures/business.json) 按会话独立回放。默认适配器仅查看提取器选中的受控证据，使用明确的操作记录生成结构化测试答复。它不访问期望文件。
- [标签](expected.json) 按样本编号记录问题类型、尝试后仍失败的动作和复验前动作。没有标签的 ID 必须停止提取。新增正例时须同步提供标签。验收同时要求所有正例恰好调用一次、反例零调用、两项目的等价方法指纹相同。
- 精确率为完整命中标签的案例数除以全部输出数，召回率为完整命中标签的案例数除以正例数。零分母用 null 表示。负例正确停止独立计数。重复项目保留在逐例分母中，去重数另列。
- 组合部分使用真实 MCP 客户端、HTTP 和临时数据库。先测没有获批边的路径，再验证两条边和新观察，最后检查缺失前提、反例、删除及禁入。当前内置的时间窗口转分段计时规则可在无边时工作。验收重点是第二个观察出口能否正确进入或阻止第三种方法。
- 脱敏检查只针对本集合中设计的标记和绑定字段。合成正例通过不代表真实对话精确率。重复运行相同样本不能增加独立样本量。

## 接入自己的测试适配器

`run.ts` 导出 `evaluate(extract)`。适配器接收 `Input`、模型路由和 AbortSignal 并返回结构化答复，参见 `src/client/observe.ts`。在修正流程中，可用 `repairAnswer(input, raw)` 把模型输出转为内部结构，随后仍由产品验证引用、动作和判据。对相同窗口不可根据答案反复重试或更换预期。接入真实模型前先核实路由与数据权限。默认 GitHub 工作流不会加载凭证或调用真实模型。

建议把新增项目和问题族留作独立评测。在固定模型、工具和预算下比较无提示、仅规则、单方法、完整关系及撤去关系。还应报告独立业务验收、错误引导、正确停止、时延和用量。

## 混合语义与跨项目对照

- `node --import tsx --test tests/matrix.test.ts tests/open.test.ts` 运行结构化边界和真实回环 HTTP、MCP 测试。`fixtures/recorded-frames.json` 固定 RC6 在公开语料上的请求，离线回放只验证检索。`expected.json` 中 `open-` 开头的三个正例由 `tests/open.test.ts` 单独核对，修正类指标只统计业务回放集。
- `mixed.json` 每行包含公开问题、必要键和禁止键。`open-model.mjs` 每题发起一次 DSH 模型请求，记录工具调用、参数是否合法和各键命中。`live-paired.mjs` 使用真实 SQLite 读回、三组独立合成问题、临时内网回环服务和插件挂钩，测量发布后另一个使用者是否拿到正确方法 ID。只向模型提供本机语义工具。不执行模型提出的操作。
- 模型脚本均为显式启用。为获准的测试环境提供仓库外的本地 ES 模块，导出异步 `open()`，返回 `{llm,route,close}`。`llm` 实现 DSH 的 `prepareCall` 接口，`route` 是已获准的 provider 和 model，`close` 释放宿主。设置 `SYNAP_SYNTHETIC_ONLY=1` 后执行 `npm run eval:open -- <适配器文件>` 与 `node --import tsx/esm evals/live-paired.mjs <适配器文件>`。合成验收仍会消耗模型资源。禁止把真实会话或凭证写入这些文件。

## 无预设分类的学习与纠错

先读[整体方案](../DESIGN.md)与[合成题对照](LEARNING-C.md)。`node --import tsx --test tests/evolution.test.ts tests/scope.test.ts` 测相邻轮次、冲突、三层依赖失效、授权计时和预算。`node --import tsx/esm evals/learning-report.mjs .work/replay --extraction-only` 可对三轮共 48 条公开输入的提取结果单独评分，无需运行迁移对照。报告严格区分无调用、错误和正确拒绝。按 [LEARNING-C](LEARNING-C.md) 准备适配器后，另可运行 `node --import tsx/esm evals/evolution-model.mjs $adapter .work/replay/evolution.jsonl`。输出为 4 道公开题各 3 轮，逐条记录来源校验、字段命中或正确停止。无项目名操作允许属性包含“检查”，跨行规则核对完整范围、条件、对象和值。无授权时只运行离线测试。

## 语义稳定性与项目专有知识

参见[本轮对照报告](SEMANTIC-STABILITY.md)、[汇总数据](semantic-results.json)和[项目案例](project-cases.ts)。模型实验均只用公开合成题。项目测试启动临时团队库并写入合成方法，不会连接正式团队库。仅使用已获准的模型路由，先确认资源与用量。以下命令在仓库根目录用 PowerShell 运行。

### 无模型回归

```powershell
node --import tsx --test tests/semantic.test.ts tests/project-knowledge.test.ts tests/matrix.test.ts tests/open.test.ts
node --test evals/semantic-score.test.mjs
```

### 真实模型的项目验证

仓库外适配器与上节一致。将 `$adapter` 和 `$env:SYNAP_EVAL_MODEL` 分别设置为本机获准的适配器文件和指定模型名，`$run` 选择新的实验目录。日志不进入版本库，命令中的输出重定向会覆盖同名文件。

```powershell
$env:SYNAP_SYNTHETIC_ONLY = '1'
$run = Join-Path '.work' ('public-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run
node --no-warnings --import tsx/esm evals/project-knowledge.mjs $adapter 3 all > "$run/projects.jsonl"
node --import tsx/esm evals/project-report.mjs "$run/projects.jsonl" 3 all
```

`all` 每次建库使用三个隔离的生产者，预期三次提取调用。每轮另有 12 次插件检索和 8 次独立业务判断。把两条命令末尾的 `all` 换为 `recall` 可只做检索。`abstract` 组没有规则时应停止，`rule` 组用显式条款核对两种相反的业务要求。只给内部别名时成功的标准仍是取回正确方法，不能把未命中记为复用成功。所有资料为虚构，不使用真实项目路径、命令参数和用户身份。

### 同模型、同预算的语义对照

```powershell
New-Item -ItemType Directory -Path "$run/base"
git archive 9a4b9b1 src -o "$run/rc1.tar"
tar -xf "$run/rc1.tar" -C "$run/base"
node --no-warnings --import tsx/esm evals/stability.mjs $adapter "$run/base" "$run/results.jsonl" base,evidence 1,2,3 all 4
node evals/stability-report.mjs "$run/results.jsonl" > "$run/results.json"
```

`base` 保持旧模型参数和解码器，`evidence` 使用工作区版本。每轮每组 44 题，三轮对照共 264 次单次请求。`core` 仅原题，`holdout` 为 12 道新增双语题，`both` 为前两组，`audit` 为追加 8 题，`all` 为三组。可另用 `prompt,schema 1 core 4` 重放两组早期单因素对照。改变实现或模型后请使用新目录。相同文件只能用于同一实施版本的中断续跑，失败和超时会保留。

`stability-report.mjs` 拒绝缺题、重复试次和同一题不同请求契约混合统计。`stability-replay.mjs` 可把本轮保存的有效受控字段再交给当前解码器，用法为 `node --import tsx/esm evals/stability-replay.mjs <原流水> <新流水>`。可附加一份旧解码器的模块路径，逐题核对旧投影。回放不触发模型，不恢复非法参数，不能代替重新实测。原始模型成绩和解码后成绩分开记录。
