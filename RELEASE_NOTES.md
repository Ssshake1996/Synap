## Synap 1.1.0-rc.1

本版面向内网试用和开发者验收，现有 1.0.0 仍为稳定版。请配套升级服务端与 DSH 插件，词典不匹配时同步暂停。先在副本上升级，保留个人库、团队数据和最新禁入档案。

- 业务方法保留原始判据、曾经无效的动作、修正步骤、两次独立复验和停止条件。配置、缓存、状态绑定、数据读回及带目标清单的测试均有示例。
- 组合检索可等待新观察，按已核验的修订继续。顺序对照指向计时排查，超时仍不能证明缓存过期。
- 新增工具判读、人工复核、反例隔离和删除后禁入。保留 DSH 个人工作台与独立 MCP。
- 源码包附 [Agent 指引](https://github.com/Ssshake1996/Synap/blob/v1.1.0-rc.1/AGENTS.md)、[可执行示例](https://github.com/Ssshake1996/Synap/tree/v1.1.0-rc.1/examples)、[合成用例](https://github.com/Ssshake1996/Synap/tree/v1.1.0-rc.1/fixtures)、[评测](https://github.com/Ssshake1996/Synap/tree/v1.1.0-rc.1/evals) 和 [流水线](https://github.com/Ssshake1996/Synap/tree/v1.1.0-rc.1/.github/workflows)。

开发者在源码根目录运行 `npm ci`、`npm run example:compose`、`npm run accept`。默认不依赖模型账号。使用 Node.js 24.11.1，打包另需 Python 3.10+。

已在 20 个合成案例上检查提取与停止条件，并验证两条关系的独立对照。真实会话小样本缺少完整业务验收链，暂不能估计实际跨项目解题收益。发布包不含个人会话和凭证。

成员下载 tgz，运维下载 server ZIP，开发者下载 source ZIP。分发前使用 SHA256SUMS.txt 校验文件。
