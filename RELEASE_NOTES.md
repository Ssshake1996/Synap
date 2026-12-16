# Synap 1.2.0-rc.1 · 开放方法与混合语言检索

供内网小范围试用。DSH 主模型可用本机工具 `synap_context` 解释多问、已观察分支、假设和排除条件。新机制可由变量、测量、范围与验证步骤组成，不需要预设问题族。模板区分 PostgreSQL 状态查询、重载信号、NGINX 检查与重载等操作。插件不会根据建议自动执行命令。

**升级前请阅读[部署指南](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.1/DEPLOY.zh-CN.md)。** 团队端只提供 `/v2` 同步协议，独立 MCP 保持 `/mcp` 和五个只读工具。备份个人库、团队库、配置、独立删除档案。准备离线 tgz 后成套切换。原有 DSH 模型、可选服务端模型和更新服务应由运维配置在获准内网。

## 验收结果

- 163 项自动化测试通过，含 48 项边界对照。隔离 PostgreSQL 18.1 与 pgvector 0.8.1 完成冷备、删除后恢复、再启动验证。
- 使用真实模型与合成业务，快照反序、跨日归属、重复投递三条方法均成功发布并从独立会话召回。验证器需要提供 `synap.paired/1` 受控读回契约。
- 24 个中英文、SQL 与命令问题的两轮结构化工具实测分别满足 17 和 14 题。末轮有 8 次参数不合规、1 次没有工具调用、1 次漏掉变量。模型理解仍不稳定。未使用真实个人会话，未验证生产环境解题收益。详见[验收记录](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.1/ACCEPTANCE.md)。

## 获取与复测

成员下载 `dsh-synap-1.2.0-rc.1.tgz`。服务端、源码和试用工具分别对应 server、source、pilot 压缩包，对照 `SHA256SUMS.txt`。可选的 `synap-updates-1.2.0-rc.1.zip` 独立签名，解压后部署到内网 `/updates/`，执行 `doctor.js --updates` 检查。

源码包包含示例、公开语料、测试和 GitHub Actions。运行 `npm ci`、`npm run example:open`、`npm run example:compose`、`npm run accept`。真实模型验收另需[显式选择本地适配器](https://github.com/Ssshake1996/Synap/tree/v1.2.0-rc.1/evals)。
