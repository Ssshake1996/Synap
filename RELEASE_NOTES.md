# Synap 1.2.0-rc.3 · 从非标准表述学习与跨来源组合

供内网团队试用。详见[整体方案](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.3/DESIGN.md)与[中文部署和升级](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.3/DEPLOY.zh-CN.md)。

- DSH 主 Agent 可在同一轮复核口语、跨行和中英混合表达，自动提取关闭时一并暂停。原始消息和执行实例保留在端侧。
- 陌生项目可用开放方法名寻找已有做法。只有定义时单独解释词义。各来源分别掌握前提检查时，可提出待验证的组合。不会自动执行或将推测发布成事实。
- 服务端按预算巡检同范围的可疑冲突，暂停不可靠建议。撤回和更正使下游过期。独立 MCP 仍有六个只读工具。
- 公开合成题三轮中，非标准正例完整命中 17/24，反例正确停止 18/18。对照结果及额外成本见[模型评测](https://github.com/Ssshake1996/Synap/blob/v1.2.0-rc.3/evals/CONVERSATIONS.md)。尚无真实团队提速结论。

升级前备份团队库、独立删除档案、配置与个人库。保留原库编号，成套升级服务端和插件。使用 `/v2` 同步和 `/mcp` 内网只读检索，替换后保存工作并完整重启 DSH。服务端语义巡检需要获准的内网模型。

成员安装 `dsh-synap-1.2.0-rc.3.tgz`。运维使用 `synap-server`。`synap-source` 含用例、流水线和真实模型评测脚本，`synap-pilot` 供试用验收。`SHA256SUMS.txt` 覆盖以上四个包。`synap-updates` 是独立签名的内网更新包。
