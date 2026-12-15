# Synap 1.1.0-rc.2 · 内网团队方法库

团队共享的是能跨对象复用、能复测、知道何时停止的处理方法。个人环境事实留在成员电脑。服务端独立提供 MCP，DSH 是首个客户端。默认空库，不包含演示会话、成员凭证或模型密钥。

[下载 1.1.0-rc.2](https://github.com/Ssshake1996/Synap/releases/tag/v1.1.0-rc.2) · [稳定版 1.0.0](https://github.com/Ssshake1996/Synap/releases/tag/v1.0.0) · [架构与数据流](ARCHITECTURE.md) · [验收范围](ACCEPTANCE.md) · [版本记录](CHANGELOG.md)

**1.1.0-rc.2 候选版** 在“我的知识 → 团队服务”中设置一个内网地址，推送、回流、主动召回、MCP 与签名更新共用该地址。同库成员共享已发布的方法。新版还改进了增量提取、工具证据复核、跨方法追问和试用验收。真实团队的增量收益仍需留出任务验证。

## 用 Agent 开发与验收

[Agent 开发指引](AGENTS.md) · [运行示例](examples/README.md) · [合成会话](fixtures/business.json) · [评测口径](evals/README.md) · [持续集成](.github/workflows/ci.yml) · [发布流程](.github/workflows/release.yml)

[第一阶段本机试用工具](evals/pilot/README.md) 支持只读采集 DSH 会话、双人盲标、按证据核对漏提与错误泛化。先用 `npm run pilot -- demo` 离线演练，`npm run pack:pilot` 生成可独立分发的工具目录。成员数据留在本机。

从仓库或源码包根目录运行。需要 Node.js 24.11.1 和 npm。打包另需 Python 3.10+。

```sh
npm ci
npm run example -- stale-cache
npm run example:compose
npm run accept
```

示例在本机用临时库运行，无需模型账号。第一个例子从六次操作中保留无效尝试、修正动作、同一目标的两次复验与停止条件。第二个例子通过真实 MCP 和 HTTP 查询复核过的方法，等待新的超时观察，再进入有前提的缓存核验。授权和判定均为隔离示范。CI 不读取开发者会话，也不会联系模型服务。

## 个人工作台

在 DSH 中打开 **Synap → 我的知识**。插件只展示当前电脑上这份个人库的处理进度。点击任一数字查看对应记录，支持方向键、Home 和 End。宽屏四列，窄屏两列。

**自动提取知识** 默认开启，设置保存在本机，重启后仍然有效。没有活跃会话任务且缺失事件已补齐时，插件使用会话配置的 DSH 模型处理符合条件的证据。关闭会请求取消正在进行的提取，丢弃迟到结果，保留原有待提取任务。暂停期间不新增提取任务或本机事实，恢复后跳过暂停期间及跨越暂停的对话轮次，继续处理原有队列和后续新轮次。

搜索、会话召回和已有知识的同步仍然可用。暂停提取不会停止发送已排队的知识。需要限制共享时请使用独立的“仅本地”开关。已经发给模型的请求无法撤回。

| 待提取会话 | 待推送知识 | 已沉淀知识 | 已推送知识 |
| --- | --- | --- | --- |
| 有增量等待分析或重试的非私密会话 | 排队等待提交的去重方法 | 本机当前有效的去重方法 | 服务端已确认接收的累计去重方法 |
| 同一会话的多个问题合计一次 | 排除本机已知重复、禁入、反馈与实验回执 | 环境事实独立保留，已失效的方法不计入 | 包括待审和后续驳回，其他人已提交而跳过的不计入 |

列表最多显示 40 条。筛选不改变数字。一个会话可能产生多种方法，多个会话也可能产生同一种方法。四个数字不能相加计算总量。团队查询与召回在后台进行，运营数据在服务端管理。

| 拿到的文件 | 使用者 | 内容 |
| --- | --- | --- |
| `synap-server-1.1.0-rc.2.zip` | 运维 | 编译好的服务端、运行依赖、启动器、管理控制台、CLI、冷备份工具、反代示例。需安装 Node.js 24.11 或兼容的 24.x |
| `dsh-synap-1.1.0-rc.2.tgz` | 成员 | DSH 适配器、客户端引擎、界面及默认服务地址 `https://synap.internal` |
| `synap-source-1.1.0-rc.2.zip` | 开发与验收 | 源码、锁文件、测试、构建脚本和验收说明 |
| `synap-pilot-1.1.0-rc.2.zip` | 试用评审 | 可离线运行的采集、验收和跨项目配对评分工具 |
| `SHA256SUMS.txt` | 分发人员 | 对照可信交付渠道核验以上文件 |

## 快速启动

部署顺序为服务端、内网域名与证书、团队分发插件。单机验证可以只用回环地址。按 `SHA256SUMS.txt` 核验文件。正式服务和成员机器都无需访问 GitHub。

在新目录解压服务包。从该目录运行 `node ops/supervise.mjs`，Windows 也可双击 `start.cmd`。启动器在服务子进程异常退出后退避重启。服务本身仅监听 `127.0.0.1:7437`。进程会创建 `var` 工作目录，试用使用随包的 PGlite 和 vector 扩展，无需下载依赖、单独安装数据库或运行 DSH。可以在另一终端执行以下检查。

```powershell
Invoke-RestMethod http://127.0.0.1:7437/health
node dist/server/admin.js stats
node dist/server/admin.js list
```

默认未指定服务端模型，候选保留待审，管理员可以手动发布。服务升级应使用新的程序目录，继续指向原数据目录。不要开两个进程写同一份数据。运维还需配置系统服务托管启动器，才能覆盖主机重启或启动器被结束。

## 接入团队内网

1. 在测试网段配置内网 DNS 和受成员系统信任的 HTTPS 证书。让 `synap.internal` 指向反向代理。参考 `ops/nginx.conf.example`，按实际网段修改访问范围，关闭正文日志。禁止映射到公网。代理与服务同机，保留原 Host，按真实连接来源限流。服务不采信客户端自报的转发 IP。
2. 为服务账号设置 `SYNAP_HOSTS=synap.internal`，使用操作系统 ACL 仅允许该账号和管理员访问数据、归档和 `operator` 目录。安装 ID 是随机来源标签，允许伪造，不能证明个人身份。能连接的机器都可读取团队方法、提候选或提交复核信号，不能直接永久删除。若存在无权读取的设备，先隔离网段。
3. 团队长期使用建议设置 `DATABASE_URL` 连接专用 PostgreSQL，预装 pgvector，确认数据库角色能初始化表、索引与扩展。默认嵌入库和外置库相互独立，切换连接不会迁移旧数据。生产接入前验证备份恢复、限流与并发。服务端连接参数由运维注入，不分发给成员。
4. 设置 `SYNAP_MODEL_URL` 和 `SYNAP_MODEL` 启用定期整理。前者是完整的内网 OpenAI 兼容 Chat Completions 路径，须支持 JSON 输出。`SYNAP_MODEL_KEY` 只在该端点要求时通过服务账号的私密环境注入。勿把密钥打包或写进仓库。内网需限制模型网关和客户端路由的实际出站目的地，程序不自行判定 HTTPS 域名是否属内网。
5. 分发统一地址的插件。成员沿用已能工作的内网 Agent，无需另办 Synap 账号或填写令牌。若改用自有域名，由运维重新打包并同步修改反代和 `SYNAP_HOSTS`。

示例为 PowerShell 环境，仅演示非敏感配置。生产应把相同配置交由服务管理器持久管理。

```powershell
$env:SYNAP_HOSTS = 'synap.internal'
$env:SYNAP_DATA = 'D:\SynapData'
$env:SYNAP_ARCHIVE = 'E:\SynapGovernance'
$env:SYNAP_MODEL_URL = 'https://models.internal/v1/chat/completions'
$env:SYNAP_MODEL = 'review-model'
node ops/supervise.mjs
```

`PORT` 默认 7437。`SYNAP_REVIEW_MS` 默认 60000，最小 5000。每次最多处理 `SYNAP_CANDIDATE_BATCH` 个候选与 `SYNAP_REVIEW_BATCH` 个到期方法，默认分别为 12 和 8，各自上限 100。任务按顺序运行，上次结束才安排下一轮。根据 `stats` 的 due 数、模型耗时与预算调节。未设模型时不进行自动裁决。

### 可选语义检索

设置 `SYNAP_EMBED_URL` 为内网 OpenAI 兼容 Embeddings 完整路径，`SYNAP_EMBED_MODEL` 和 `SYNAP_EMBED_DIM` 必须与端点匹配，维度支持 2 至 4096。密钥如需使用，由服务账号注入 `SYNAP_EMBED_KEY`。更换权重而模型名称不变时递增 `SYNAP_EMBED_VERSION`。服务约每 15 秒检查一次，按批重建当前发布版的向量。模型空间或修订不符的向量不参与排名。查询编码超时、模型停用或索引尚未建好时保留关键词、分支与结构检索。禁用时去掉端点和模型两个配置再重启。

## DSH 客户端

成员从团队分发渠道安装一次插件。桌面端使用 desktop 配置，Web 端将下例中的 desktop 改为 web。首次安装后重启对应的 DSH 实例。

```powershell
dsh plugin --profile desktop add 'D:\Packages\dsh-synap-1.1.0-rc.2.tgz'
```

- 运维预配的默认地址可用时无需操作。否则进入“我的知识 → 团队服务”，填写一个 HTTPS 内网地址，选择“测试连接”，核对地址与库编号后“保存并应用”。支持反代子路径，粘贴结尾的 /v1 或 /mcp 会归一到根地址。恢复默认也须测试并保存。插件中保存的地址优先于 SYNAP_URL 和包内预设。连接目标限内网私有地址或本机回环，禁止携带凭证、查询参数或片段。运维仍应限制出站网络与可信 DNS。
- 首次连接会补推本机合格的非私密积压。同一库迁址保留队列。若库编号不同，选择只连接新库，或另行复制原库里本机有资格共享的抽象方法。旧会话、原始证据、回执、试验和未提取任务不迁移。切换后请在新会话工作。未确认的库变更会暂停同步。复制出来用于独立部署的数据库要在离线分叉时分配新的 team_id，原库正常恢复保留原值。
- 工具说明与参数由插件从 /mcp 自动发现并注册。当前会话的工具列表没有刷新时请新开会话。复核建议需本人在面板确认。请勿再给同一实例重复配置 Synap MCP。
- 侧栏显示四项个人统计，本机事实、处理记录和授权验证在下方按需展开。新会话的用户问题会触发有限时的召回，只有在线核验过的已发布版本能进入模型上下文。安装前的对话不会被批量回看。
- 在首次提供私人内容前先打开“仅本地”，或者在该条消息中写 `#仅本地`。已保护的会话和派生会话保持私密，关闭开关后用新会话恢复共享。私密会话仅做本机规则记录，不调用 Synap 的辅助模型。自然语言提示可能漏判，事后声明无法撤回已经传出的数据。宿主自身的对话请求由 DSH 控制。
- 个人库存放于 `DSH_HOME/synap/personal.sqlite`，未设置 DSH_HOME 时用用户目录下的 `.dsh/synap`。数据未额外加密，需保护本机用户目录和备份。离线可检索个人记录，保留本机同步队列和有限的团队缓存。离线不把未核验的团队版本带入新会话。已断开的客户端在重连前不能得知新删除。手动“立即同步”会触发拉取和补推。
- 本机试验可在启动 DSH 的终端设置 `SYNAP_URL=http://127.0.0.1:7437`，用 `SYNAP_HOME` 指定测试数据目录。仅供调试。模型调用会增加本机 Agent 用量，须在许可的内网路由上使用。
- 卸载用 `dsh plugin --profile web remove dsh-synap`，保留独立个人库。首次安装、更新、回退前应先关闭相同配置的其他实例。若要完全清除本机数据，先按团队保留政策处理未同步记录。

当调用回执正文和宿主标志有出入时，客户端可在下个步骤自动查找已复核的判读方法。用户问题优先，工具提示与其他方法共用三项目标和 600 字节预算。某类对照在同一会话中只排队一次。若没有独立验收，业务结论保持未知。

### 本地对照与共享

在 MCP 中查看 `knowledge_hypotheses` 提供的待验证假设和停止条件。获准后在“我的验证”填写 `id@rev`，明确启动本机记录，按每轮显示的随机标记发起测试。对照次序、授权范围与结果提交见 [插件使用说明](plugin/README.md)。对照只支持可校验的 Node 测试汇总。验证结论仍需服务端复核。

## 独立 MCP

其他 Agent 可直连 `https://synap.internal/mcp`，传输使用 Streamable HTTP。本机试验地址为 `http://127.0.0.1:7437/mcp`。第三方客户端也须在请求发出前保护隐私。DSH 适配器自带受控检索，无需再注册相同入口。

| 工具 | 输入示例 | 返回 |
| --- | --- | --- |
| `knowledge_search` | `{"problem":"order","actions":["single","group"],"limit":3}` | 当前方法、适用前提、操作、验证、边界与版本。actions 可选 |
| `knowledge_get` | `{"id":"方法 UUID","revision":1}` | 精确版本。省略 revision 可查询当前版本 |
| `knowledge_related` | `{"id":"方法 UUID"}` | 方法内部关系、生效的跨方法关系和同类参考 |
| `knowledge_plan` | `{"goals":[{"problem":"order","when":"waitFails"},{"problem":"cache","conditional":true}]}` | 按实际观察求解，返回有条件的步骤、停止原因与版本戳 |
| `knowledge_hypotheses` | `{"problem":"order"}` | 待验证的关系、基线、处理、反例和停止条件 |
| `knowledge_report` | `{"id":"方法 UUID","revision":1,"reason":"missing_condition"}` | 复核信号。可选 wrong、outdated、privacy、evidence_lost |

工具输入采用受控代码，`tools/list` 提供枚举。同步和候选提交另走 `/v1` HTTP 接口。服务端没有读取个人会话或列出个人事实的入口。

## 运维裁决与回滚

服务保持运行，在同机使用相同的 `SYNAP_DATA` 和工作目录。运行 `node dist/server/console.js` 并在同机打开终端给出的私密链接。端口随机，必要时用 `SYNAP_CONSOLE_PORT` 指定。链接仅在本次控制台进程有效，使用后关闭该进程，不转发端口或链接。可在“复核工作台”查看方法、历史修订、反馈和关系，也可直接使用 CLI。管理命令通过本机受限目录传递。命令中的尖括号代表实际值。

```text
node dist/server/admin.js list
node dist/server/admin.js stats
node dist/server/admin.js inspect <方法UUID>
node dist/server/admin.js history <方法UUID>
node dist/server/admin.js publish <候选UUID>
node dist/server/admin.js reject <候选UUID>
node dist/server/admin.js hide <方法UUID> <当前修订号>
node dist/server/admin.js keep <方法UUID> <当前修订号>
node dist/server/admin.js restore <方法UUID> <当前修订号> <历史修订号>
node dist/server/admin.js delete <方法UUID> <当前修订号>
```

`list` 查看待审、隔离、反馈与近期操作。`hide` 隔离但允许恢复。`keep` 解除隔离或确认保留。`restore` 将旧内容作为一个更高修订发布，旧任务不能覆盖它。`delete` 是永久裁决，清除方法正文、边和版本正文，保留禁入指纹和审计。删除后没有恢复命令。`hold` 候选需人工对比已删内容的适用范围后处理，未知改写不得盲目放行。

受依赖失效影响而隔离的派生版本无法直接用 `keep` 或 `restore` 绕过复核，须重新验证、修订并提交。方法的永久禁入按规范化指纹和已登记的历史别名执行。同一主题的新结构转人工复核，无法自动证明所有改写语义等价。

### 备份、恢复和升级

先停止写入并单独保存最新禁入归档。内置 PGlite 可以在服务正常停止后用下列命令冷备。备份目录和恢复目标均应为全新路径。恢复操作校验文件摘要与归档前缀，重放较新的永久裁决，切换同步代次，不覆盖原库。恢复后核对 `SYNAP_ARCHIVE` 指向的独立归档及权限，验证后再开放流量。

```text
node ops/backup.mjs save <新备份目录>
node ops/backup.mjs verify <备份目录>
# 将 SYNAP_DATA 改为全新恢复目录
node ops/backup.mjs restore <备份目录> <最新禁入归档目录>
```

外置 PostgreSQL 使用独立的数据库备份工具和恢复流程。同时备份数据库和独立的 `SYNAP_ARCHIVE/permanent.jsonl` 追加档案。未指定归档目录则使用 `SYNAP_DATA/governance`，存在同盘丢失风险。建议将归档放在独立持久介质并保护其完整性。用旧库恢复时，先停止服务、隔离流量、恢复数据库、挂载**最新且已核对完整**的归档。单次以 `SYNAP_RESTORE=1` 执行 `node dist/server/main.js`，服务会在监听前重放禁入并更换同步代次。核对后停止并清除该变量，再正常启动。归档缺失或无法证明完整时不要开放旧库。系统无法判断数据库和归档同时回到了同一个过期时间点。

从 1.0.0 或 0.1.0 升级时，先保存旧程序、服务数据、禁入档案和各客户端个人库。在副本上启动新版，等待字段补建和受控词索引回填。升级客户端后再恢复正常访问。1.1 新增工具判读词典和本机对照记录。字典版本不一致时同步暂停，旧客户端须升级。未变更的旧卡片保留原指纹。升级前未完成的调用如缺少新版本的目标标识，只作未验证处理。需回退时先隔离流量，保留新增数据，使用升级前的匹配程序与备份，重放最新禁入记录。旧程序若无法读取新版归档或数据，保持隔离并向前修复。

## 构建与更新

源码构建机需 Node.js 24.11、npm、Python 3 和可用的依赖缓存或内部 npm 镜像。独立服务压缩包已带运行依赖，目标内网无需再运行 npm 安装。

```powershell
npm ci
npm run accept
$env:SYNAP_PACKAGE_URL = 'https://synap.internal'
npm run pack:plugin
npm run pack:server
```

### 内网更新分发

团队统一从当前服务地址的 `/updates/` 取包。安装包固定了项目 Ed25519 公钥。插件不访问 GitHub。运维在允许的中转环境核对发布包后，将签名更新压缩包里的摘要命名文件和 `plugin.json` 部署到 [反代示例](ops/nginx.conf.example) 的静态目录，先上传文件再替换清单。仅启动 Synap API 不会产生更新清单。未提供清单时，知识服务与本机处理照常运行。

- 启动连接成功及约每六小时检查，也可在“团队服务”手动检查。先验签、有效期、版本与文件摘要，再通过 DSH 插件管理器安装。若宿主要求授权或重启，按宿主和面板提示操作。无管理器时提示手动安装。正式版只接收更高正式版。整包清单默认有效 90 天，签发后请及时分发。失败时保留当前可运行版本，整包回退需通过宿主重新安装已核验的旧包并保留兼容数据库备份。
- 组织自行签名时，构建初次分发包和后续包前都用 `SYNAP_PACKAGE_KEY` 指向组织公钥 PEM。构建后在隔离签名机用 `SYNAP_SIGNING_KEY` 指向私钥文件，执行 `npm run sign:bundle`。部署 `release/updates`。签名脚本会核对包版本和内置公钥。私钥只留在签名机。不能从更新站点临时取信任公钥。
- 可选的同版本引擎修补用 `npm run sign:engine -- 2`，此后序号严格递增。引擎清单 `manifest.json` 有效期 14 天，绑定随包版本。重启后试运行，加载失败或 20 秒内异常退出将回退到随包引擎。试运行仅覆盖启动存活。宿主界面、加载器或清单变更应签发整包。

发布前在干净工作区运行 `npm run package`，依次执行验收、打包、文件校验和隔离启动。推送 main 和 PR 会运行 Windows 与 Linux 验收。维护者确认版本号、发布说明和验收结果后推送匹配的版本标签，发布工作流会重新打包、验证草稿附件，再发布对应版本。带 `-rc.N` 的版本始终标记为预发布。

更多实现边界与演进示例见 [系统架构](ARCHITECTURE.md)，测试环境与局限见 [验收记录](ACCEPTANCE.md)。
