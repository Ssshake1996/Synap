# Synap 1.2.0-rc.12 · 本机提取失败日志

在发生故障的电脑上安装新版插件，完全退出并重启 DSH。记录从升级后的新失败开始，RC11 服务可继续使用。

- 后台、实时与手动补提的失败写入个人库旁的 `logs/extraction.jsonl` 和 DSH 宿主控制台。按「我的处理记录 → 最近会话分析」的会话短编号查找。
- 区分会话读取、路由、网络、超时、HTTP 状态、输出截断、解析、证据校验和个人库写入。提供耗时、处理方式及计划重试时间。
- 原始对话、模型正文、原始异常、地址和凭证不写入日志。日志保留在本机，约 1 MiB 自动轮转，另留两份。
- 个人库写入失败保留任务重试。日志写入失败不阻断提取。

[查询命令和错误码](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.12/DEPLOY.zh-CN.md#extraction-log) · [验收记录](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.12/ACCEPTANCE.md)
