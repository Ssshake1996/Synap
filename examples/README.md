# 用 Agent 跑通两条链路

在仓库根目录先执行 `npm ci`。依赖安装完成后，以下两个例子可在本机运行，无需账号、DSH、模型或独立数据库。所有输入均为合成数据。

## 一条业务方法怎样提取

```sh
npm run example -- zh-cache-control
npm run example -- zh-different-subject
npm run example -- stale-cache
npm run example -- missing-rerun
npm run example -- wrong-target
npm run example -- patch-target
```

`zh-cache-control` 使用“对象编号”“实际值”等中文回执，应提取和 `stale-cache` 相同的方法，指纹一致。`zh-different-subject` 换了复验对象，即便数值相同也应停止。其他负例包含读回不足与中英字段冲突。

`stale-cache` 逐轮回放六次调用。先独立读回发现不符，重新设置目标值后仍不符。使目标缓存条目失效后，按原判据连续两次读回一致。输出应保留设置后仍失败的反例、核对步骤、适用范围、授权要求和停止条件。一个读回成功、换目标复查或只有写入回执，都不能导出同样的修正方法。

[输入集合](../fixtures/business.json) 由 [回放器](replay.ts) 转为 DSH 事件。`domain` 选择 state、cache、config、data 或 tests。`events` 中的 bad、ok 表示失败和通过的独立验收，set、reload、rebind、invalidate、patch 表示有回执的操作。other、otherExpected、conflict、skip、zero、rejected 等用于反例。输入数据中的文字不会作为命令执行。

## 何时从 A 进入 B、C

```sh
npm run example:compose
```

[完整示例](compose.ts) 使用两张[公开诊断卡](../fixtures/diagnosis.json)和刚提取的缓存修正方法。临时启动 PGlite、HTTP、MCP 和独立的本机 SQLite。合格的方法直接发布。两个候选关系在批准前必须有独立对照。程序分别在固定的虚拟时钟模型和缓存模型上调用 [Node 测试](probe.mjs)，各跑 A、B、A、B 四轮。A 的验收失败是预期的基线。验证相同测试清单、相同失败项、两次处理成功后，示例在隔离库模拟同意和运维批准。不要把该授权方式带到成员环境。

| 当前证据 | 预期返回 |
| --- | --- |
| 单跑正常、整组失败、等时等待也失败 | 先核对顺序对照，再分段计时。等待 B 的新观察 |
| B 已确认超时 | 仅在缓存参与且随时龄变化的条件下比较读回值。仍须独立验证 |
| 只有前序组失败 | 停在共享状态检查 |
| 比较结果不稳、缺少前提、修订过期 | 停止或舍弃不适用的后续步骤 |
| 反例推翻第二条边 | 新计划不得带出 C，旧计划复核失败 |
| B 被删除 | 旧的续查依据失效。删除 C 后同一指纹在冷却期内被拒绝，期满需新验证 |

MCP 调用 `knowledge_plan` 时先传 `{"goals":[{"problem":"order","when":"waitFails"}]}`。若第一条路径为 `awaiting-observation`，只在第二个方法确有新观察后继续。下例中的 `plan` 是上一次经核验的结构化返回。传入的只有受控键和修订引用。

```js
const [a, b] = plan.paths[0].steps
const ref = ({ id, revision }) => ({ id, revision })
const next = { goals: [{
  problem: "order", when: "waitFails",
  follow: { root: ref(a.item), via: ref(b.link), at: ref(b.item), when: "timeout" }
}] }
```

下游应用须检查 `reason`、条件、版本和有效期。接口始终只给建议。DSH 客户端能在同一会话短期保留已展示的两步路径，收到“按上一步继续，分段计时已确认超过时限”之类的明确观察后续查。推测、否定和已经撤回的路径不能用作验证依据。

## 对照适配器

运行 `npm run example:open`。SQLite 在内存中按顺序和倒序写入两个快照，读取最后版本。对照组加入“只接受更高版本”的条件，反例中不应再提炼版本倒退方法。`open.ts` 的 `play` 展示了工具事件格式。更换验证器时从实际隔离环境读取结果，先获得操作许可。

一次调用的入参由 `protocol=synap.paired/1`、`target`、`fixture`、`criterion`、`factor`、`scope`、`measure`、`unit`、`arm` 组成。对象、环境和判据字段使用本地不透明值。结果回显上述绑定，附独立读取的 `actual`、新 `sampleId` 和布尔型 `independent`、`reset`、`controlled`。工具无法证明条件时不得填真。执行者需信任验证器本身。普通终端输出不能冒充此契约。正式提取只给模型窗口内序号、分组、受控角色和抽象差异。
