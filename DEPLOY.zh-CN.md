# Synap 1.2.0-rc.13 部署与运维

<a id="team-network"></a>
### 从 RC12 升级到 RC13

先备份原团队库、配置和删除归档，记下团队编号。用隔离副本启动新服务，确认正常后再更换正式进程。保留原库、归档、服务地址和反向代理。首启自动添加同名索引和审核表，补齐有效旧定义及结构化用法的索引。无需额外数据库或重新提取历史会话。确认反代允许只读的 `POST /v2/network`。如使用路径白名单，应与其他 `/v2/` 接口同样转发 `x-synap-team`，禁止缓存。

在服务所在机器执行。若监听端口不同请替换 7437。

```powershell
$base = 'http://127.0.0.1:7437'
Invoke-RestMethod "$base/health"
$meta = Invoke-RestMethod "$base/v2/bootstrap"
$meta | Select-Object teamId,teamNetwork
$headers = @{ 'x-synap-team' = $meta.teamId }
Invoke-RestMethod "$base/v2/network" -Method Post -ContentType 'application/json' -Headers $headers -Body '{}' |
  Select-Object team,total,links,pages,stale
node dist/server/admin.js agent
node dist/server/admin.js patrol
node dist/server/admin.js senses
```

健康版本应为 `1.2.0-rc.13`，`teamNetwork` 为 true，`teamId`、图谱的 `team` 与原库编号一致，`stale` 为 false。空库总数为零。再分发 RC13 插件，成员完全退出并重启 DSH，进入「团队知识图谱」。旧服务会提示升级，离线只保留个人列表和提取能力。回退时恢复原服务和配套插件，保持原库与归档。旧服务不读取新增审核表。禁止多个服务进程同时写同一库。

**自动审核**　按下文配置服务端内网 Agent 并重启，`agent` 应显示 `ready` 和 `senseReview`。候选先发布，重复请求和相同内容不会产生额外条目。每分钟最多预留一个同名任务，受巡检周期、单批剩余名额和 `SYNAP_SENSE_REVIEWS_DAILY` 限制。错误或中断占名额，24 小时后可重试。没有模型时可直接查询和人工裁决，系统不会按名字自动认定同义。

**管理员纠正**　仅在服务器本机、相同的 `SYNAP_DATA` 下执行。`senses` 默认最多列出 30 对待审和 30 对近期审核，可追加具体术语。先逐项核对左右原文摘要、适用条件及两侧 ID、修订。下例在 PowerShell 7.3 及以上版本对指定的一对记录生成拆分命令，先查看生成的 JSON 再执行最后一行。

```powershell
$rows = @(node dist/server/admin.js senses LUN | ConvertFrom-Json)
$rows | Format-List
# 按实际裁决选择索引。仅当确认第 0 对合错时使用以下选择。
$pair = $rows[0] | Select-Object name,a,ar,b,br
if (-not $pair.a -or -not $pair.b) { throw '请先选择一对当前记录' }
$json = $pair | Select-Object *,@{name='result';expression={'split'}} | ConvertTo-Json -Compress
$json
node dist/server/admin.js sense $json
```

`same` 为确认同义，`distinct` 为异义，`uncertain` 为暂缓，`split` 为拆开，四者均保留原始版本。拆分只影响该对修订，当前版本的自动巡检不会覆盖人工裁决。服务拒绝失效修订、跨范围或反例合并时重新列举，不能套用旧编号。撤回某条知识仍使用 `knowledge` 命令。审计记录保存在 `sense_history`。MCP 通过 `knowledge_scoped` 的 `purpose=explain` 核对释义与来源，图谱刷新后核对节点分支。

<a id="extraction-log"></a>
### RC12 提取失败日志

在发生故障的成员电脑上升级插件并完全退出和重启 DSH。RC11 服务端可继续使用，无需更改个人库或团队表。回退时恢复原内网更新包并安装已核验的 RC11 插件，重启 DSH。已产生的日志保留在原目录。

1. 在「我的处理记录 → 最近会话分析」记下八位短编号和时间。实时任务看「实时提取和同步 → 异常」。记录为“等待额度”或“证据不足”时，先检查额度或证据，不代表程序异常。
2. 在该电脑上查看个人库同目录下的 `logs/extraction.jsonl`。默认 Windows 路径是 `%USERPROFILE%\.dsh\synap\logs\extraction.jsonl`。自定义目录依次采用 `SYNAP_HOME`、`DSH_HOME/synap`。控制台按 `[Synap]` 过滤。每条失败一行，时间为 UTC，文件超过约 1 MiB 前轮转为 `extraction.1.jsonl`，再到 `extraction.2.jsonl`。
3. 以下命令在同一用户的 PowerShell 运行。可把 `$code` 改为短编号，留空则查看最近 20 条。确认终端和宿主使用相同环境变量。脚本仅读日志，按本地时间显示。

```powershell
$code = ''
$base = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $HOME '.dsh' }
$dir = if ($env:SYNAP_HOME) { $env:SYNAP_HOME } else { Join-Path $base 'synap' }
$files = 'extraction.2.jsonl','extraction.1.jsonl','extraction.jsonl'
$files | ForEach-Object {
  $file = Join-Path $dir "logs/$_"
  if (Test-Path -LiteralPath $file) { Get-Content -LiteralPath $file -Encoding UTF8 }
} | ForEach-Object { $_ | ConvertFrom-Json } |
  Where-Object { -not $code -or $_.session -eq $code } |
  Select-Object -Last 20 |
  Select-Object @{Name='localTime';Expression={([DateTimeOffset]$_.time).LocalDateTime}},
    source,session,seq,stage,code,detail,httpStatus,sqliteCode,durationMs,attempt,action,
    @{Name='localRetry';Expression={if ($_.retryAt) { ([DateTimeOffset]$_.retryAt).LocalDateTime }}} |
  Format-List
```

`source` 区分后台 `history`、实时 `live`、手动补提 `replay`。`session` 仅为本机显示用的短编号，结合时间和事件序号 `seq` 定位。尚未读到会话时可能没有编号。失败记录保留当时的状态，是否已恢复请刷新插件确认。

| 阶段或错误码 | 优先检查 |
| --- | --- |
| `list`、`read`、`recheck` | DSH 会话列表、原会话读取、提取后的二次核对。检查文件是否可读，历史是否完整 |
| `route` | DSH 默认模型、适配器及授权状态 |
| `model / http` | 用 `httpStatus` 和 `detail` 检查授权、限流或服务端异常。这里指模型调用 |
| `network`、`timeout` | 模型路由的网络、证书、响应耗时，或 DSH 返回的超时。后台调用与修复共用 90 秒时限 |
| `max_tokens`、`incomplete_reply`、`invalid_json` | 输出被截断、未正常结束或未得到可解析的 JSON 结果 |
| `validate` | 输出结构不合格或证据校验未通过 |
| `write / storage` | 个人库写权限、剩余空间、数据库占用及 `sqliteCode`。保留原库，恢复条件后等待重试 |
| `model_failed`、`processing_failed` | 缺少可安全记录的更具体分类，结合时间核对宿主或模型服务运行状态 |

`action=retry` 时 `retryAt` 表示计划重试时间，执行仍取决于空闲、额度和开关。`repair` 表示当轮再试一次，`kept_prior` 表示保留已合格部分，`quarantine` 表示本次结果搁置，`manual` 需要重新预览补提。`next_scan`、`next_tick` 表示后续扫描或调度时再检查。

日志不写原始异常、模型内容、会话原文、地址或凭证，不进入团队请求。只记录安装后新发生的失败。主动暂停或切回前台导致的取消不会记为模型故障。没有文件时检查版本、目录和是否已出现新失败。文件不可写时查看控制台的 `extraction_log_unavailable`。排障仅提供必要的脱敏行，勿转发个人库或整个目录。

### 从 RC10 升级到 RC11

本次同名概念整理在成员电脑上完成，旧库直接可读。保留个人 SQLite、DSH 配置和服务地址，安装插件后完全退出并重新打开 DSH。在「我的知识 → 概念」选择有多个来源的名称，切换不同记录并核对图谱。无需重新提取、清空队列或迁移团队表。RC10 服务可继续使用。需要内网自动更新时按下文替换已签名的更新包。

如需回退，恢复上一版更新目录并按原安装命令指定已核验的 RC10 插件包，重启 DSH。旧版会再次分开显示部分同名记录。更早版本还需核对下列历史升级项。

### 从 RC9 或更早版本升级

1. 按下文备份团队库和治理归档并记录库编号。先在副本上启用 RC13 服务端，再核对健康状态和原库编号。现有 PostgreSQL 或 PGlite 可沿用，无需新建图数据库。首次启动可能隔离过去误当概念的时间短语和数量短语，按下节核对历史。
2. 先升级团队服务，再安装同版插件并重启 DSH。本版保留原配置与个人库，按需新建 SQLite 流程表。首次检测到服务端支持流程时，客户端会重新读取知识索引。旧服务端没有对应能力时，流程候选会留在本机队列。可在隔离测试库运行 `node --import tsx --test tests/workflow.test.ts` 复核同步与撤回。
3. 在测试会话逐步执行已获授权的操作，进入「已沉淀知识 → 操作流程」确认顺序和字段关系。建议文字、不可解析的脚本、无最终读回均不能证明完成。历史摘要不自动还原成流程。使用 MCP 的应用可重新发现 `knowledge_scoped`，无需新增地址。
4. 需要回退时先暂停新写入和自动分发，留存当前个人库、团队库与撤回归档。使用升级前的配套版本与已验证的备份，在隔离环境检查库编号、队列、撤回和删除归档，再恢复服务。切勿直接让旧版解释新增协议，备份之后的新记录要保留并逐项核对。

### RC9 数据影响和回退

先备份，在隔离副本启动并核验，之后升级团队服务和成员插件。无需新装依赖。首次启动和后续恢复会复查存活的团队定义，识别为问句或请求的名称会新增隐藏修订。可在服务端按 `knowledge_history.event='name_review'` 核对数量和受影响编号。该操作会撤销依赖并推进同步序列，不删除原始历史。不同名称请用新证据另行提交。先确认词边界有效，再由服务端处理误判。客户端不修改团队知识。

成员重启 DSH 后在「我的处理记录 → 概念提取」查看当前库中已隔离的历史标签数。有效用法保持可用。可预览证据仍可核对的记录，确认后只在本机补提。没有合格证据时保留隔离。版本回退不会自动撤销团队隐藏修订，需要结合升级前备份、最新删除档案与服务端历史评估，避免覆盖升级后的新知识。

### 流程能力检查

沿用现有内网服务地址、MCP 和更新目录。先在隔离副本启动 RC13 服务，访问 `/health` 核对版本，`/v2/bootstrap` 核对原库编号与 `conceptChecks=true`、`workflows=true`。服务端沿用原知识表与修订治理，无需新增数据库。替换插件后重启 DSH。首次运行按需创建本机术语、线索、处理统计与补提表。旧服务未支持的检查在本机排队。首次识别新版能力会从头读取一次团队索引，保留个人知识和推送请求号。

在「我的处理记录 → 概念提取」查看模型提出、保留、未通过和当前可见数量。保留按轮统计，当前可见按来源与条件去重。可选「预览历史补提」只读核对最近 20 个旧证据窗口，每次最多选 6 个来源单一且内容未变的旧用法，确认后消耗现有每日模型额度。未保留来源证明、暂停、受保护、已失效和原文改变的材料不参与。未完成时可重新预览。不会自动回放所有历史或补传旧内容。

## 已有环境切换至 1.2

1. 约定维护窗口，暂停旧版向团队库写入。保存服务程序、配置、数据库一致备份、库编号、独立删除档案和各成员退出 DSH 后的个人库。保留安装标识和队列，不清空个人数据。
2. 在内网副本演练。首次启动会创建目录、归属、观察回执等表。服务进程需要在业务 schema 中建表、序列和索引的权限。沿用 PostgreSQL + pgvector 或现有试用库。无需另装图数据库或分词服务。
3. 更新反代至 `/health`、`/v2/`、`/mcp`、`/updates/`。服务与插件仅使用协议 2。模型供应方的 `/v1/chat/completions` 保持原样。不要将旧协议重写到新协议上。
4. 切换前可在旧地址预分发更新，或按下文离线安装新版 tgz。旧版插件可能因无法完成握手而不再检查更新。升级后重启 DSH，保留同一团队地址，检查 `GET /v2/bootstrap` 中的 `protocol=2`、`teamId` 和 `GET /v2/catalog?after=0`。运行 doctor 并检查 6 个 MCP 工具。`synap_context` 和 `synap_learn` 由插件在本机注册，独立于 MCP。检查 `scopedKnowledge=true` 并确认 `knowledge_scoped` 可见。
5. 纯内网使用须由运维将 DSH 主模型、可选服务端模型和向量端点接到获准内网路由，并从网络层禁止公网出口。Synap 使用 DSH 已有的模型资源。能连通团队地址不能证明模型链路符合该要求。
6. 检查热更新、离线队列和撤回。出现异常先隔离新旧写入，备份新增数据，按原版本还原同一时点的库和配置并核对最新删除档案。旧程序无法识别新的开放方法或删除档案时保持离线，修复后向前恢复。不要直接用旧版打开已写入新方法的库。

**给执行部署的 Agent**　先读第 1 节，按表选一条路线。完成一步就检查结果。失败时按第 7 节排障，保留原库、原配置和现场，不能通过改连空库让检查通过。完成后按第 8 节报告。

## 1. 决定部署范围

| 场景 | 操作顺序 | 通过条件 |
| --- | --- | --- |
| 公司已有 PostgreSQL 或长期团队使用 | 2 → 3A → 4 → 5 → 8 | 从服务机和成员网络检查，两个位置看到同一库 |
| 隔离试验或选用内置 PGlite | 2 → 3B → 4 → 8 | 仅试验可只测本机。团队共享还要完成第 5 节 |
| 升级、迁移、恢复 | 先读 6，再按原存储路线执行 4、5、8 | 同一团队保留原库编号，删除记录未丢失 |

部署前确定以下输入。已有的值从服务管理器或交付清单读取，缺少影响目标的值再问负责人。

- 程序目录、持久化数据目录、独立删除归档目录、服务账号、应用端口。
- 团队入口域名、可信的内网证书、获准访问的成员网段、反向代理所在主机。
- 数据库路线。外置库需要 DBA 准备空库或指定已有库、pgvector 和专用账号。保留已有库的编码和角色配置。
- 可选项包括自动更新、服务端 Agent、语义向量。先验收核心服务，再逐项启用。DSH 使用成员现有的模型路由首次提取。

**部署边界**　仅内网使用。可连接的成员可以读取共享方法和提交新方法，校验与去重通过后直接发布。客户端不填写团队数据库或模型凭证。安装标识只能关联来源。平台的密钥管理器负责向服务进程注入秘密，不要把秘密写入聊天、命令历史、日志或仓库。

## 2. 准备发布文件

1. 从 [1.2 候选版发布页](https://github.com/Ssshake1996/Synap/releases/tag/v1.2.0-rc.13) 获取文件，按公司流程送入内网。离线运行不访问 GitHub。
2. 安装 Node.js 24.x，验收版本为 24.11.1。用 `node --version` 确认。数据库工具只在外置库运维时需要。
3. 在同一下载目录对照 `SHA256SUMS.txt` 核对所用文件。四种文件都在时可执行 `sha256sum -c SHA256SUMS.txt`，Windows 可逐个用 `Get-FileHash -Algorithm SHA256 -LiteralPath .\synap-server-1.2.0-rc.13.zip`。签名更新包的核验见第 5 节。
4. 将服务包解压到**新版本目录**。以下命令均在该目录执行，先检查 `node dist/server/doctor.js --help`。应看到用法和 `--team`。服务包带生产依赖，不要在离线机重新执行 npm 安装。

| 文件 | 放在哪里 |
| --- | --- |
| `synap-server-1.2.0-rc.13.zip` | 服务器。解压后应有 `dist/server/main.js`、`ops`、`console`、`node_modules` 和本指南 |
| `dsh-synap-1.2.0-rc.13.tgz` | 成员安装的插件。首次分发保留 tgz |
| `synap-updates-1.2.0-rc.13.zip` | 可选。反代的独立静态目录，仅含签名清单与哈希命名的 tgz |
| `synap-source-1.2.0-rc.13.zip` | 开发者。源码构建与测试见 `AGENTS.md` |
| `synap-pilot-1.2.0-rc.13.zip` | 可选试用评估。不得把真实会话放入分发目录 |

下面的目录与域名均为示例。用服务账号创建和持有数据目录及归档目录，确保仅该账号和受信任管理员可读写。程序不需要写入自身版本目录。两种数据库路线都需要持久化这两个目录，保持归档独立于数据库备份。

| 配置 | 本文示例 | 检查 |
| --- | --- | --- |
| `SYNAP_DATA` | `/srv/synap/data` | 保存管理队列。内置库还在这里保存 `postgres` |
| `SYNAP_ARCHIVE` | `/srv/synap/governance` | 目录中有 `permanent.jsonl` 和 `scoped-deletions.jsonl`，需分别保护并备份。新库首次启动时创建。旧库缺档案时先找回原件 |
| `SYNAP_HOSTS` | `synap.internal` | 仅小写域名，多个用英文逗号分隔，不含协议、端口、空格、路径 |
| `PORT` | `7437` | 服务仅监听 `127.0.0.1`，代理与应用在同一主机 |
| `DATABASE_URL` | 由服务管理器提供 | 外置库必填。缺失会进入内置库路线，启动前必须核对 |

## 3A. 外置 PostgreSQL 与 pgvector

以下示例适用于新库。本文用 PostgreSQL 18.1 和 pgvector 0.8.1 做过回环验证。若复用已有库，先做第 6 节的备份，跳过建库。

1. DBA 在 PostgreSQL 主机安装与数据库主版本匹配的 pgvector。以 DBA 身份连接管理库，在 psql 执行下列示例。账号和数据库名可替换。`\password` 在交互终端中设置密码，自动化部署改由公司密钥系统提供。

```sql
CREATE ROLE synap_role LOGIN NOSUPERUSER NOCREATEDB;
\password synap_role
CREATE DATABASE synap OWNER synap_role ENCODING 'UTF8' TEMPLATE template0;
\connect synap
CREATE EXTENSION IF NOT EXISTS vector;
SELECT current_database(), extversion FROM pg_extension WHERE extname = 'vector';
```

2. 最后一条应返回目标库与一个扩展版本。给服务角色目标库的连接权限和应用 schema 的建表、索引、迁移权限。新库可用上述专用库所有者运行。确认该角色在相同搜索路径可用 `vector`。应用启动时会创建或升级 Synap 表并使用数据库锁，**每个团队库只运行一个发布进程**。
3. 在服务管理器注入 `DATABASE_URL`，格式为 `postgresql://账号:经URL编码的密码@内网库主机:5432/库名`，使用公司要求的连接加密和证书。不要打印值。检查变量已注入后进入第 4 节。

```sh
node -e "if (!process.env.DATABASE_URL) throw Error('缺少外置数据库连接配置')"
```

## 3B. 选用内置 PGlite

确认这是期望的存储方式。运行 `node -e "if (process.env.DATABASE_URL) throw Error('当前已指定外置库')"`。使用新的空数据目录或之前的同一份 PGlite 数据。只启动一个实例，不要并发打开同一数据目录。设置或取消 `DATABASE_URL` 只会改用另一数据库，已有知识不会自动迁移。

## 4. 启动并在本机检查

在服务管理器中将工作目录设为解压目录，设置第 2 节的环境变量。启动命令为 `node ops/supervise.mjs`。它监护子进程，异常退出后退避重启。若进程管理器负责重启，可改用 `node dist/server/main.js`，同一实例只选一种。不要将控制台或数据库端口直接暴露给成员。

临时验证可选用对应终端设置非敏感变量。外置库必须在**同一个服务环境**中先完成第 3A 节的配置检查。

```sh
export SYNAP_DATA=/srv/synap/data
export SYNAP_ARCHIVE=/srv/synap/governance
export SYNAP_HOSTS=synap.internal
export PORT=7437
node ops/supervise.mjs
```

```powershell
$env:SYNAP_DATA = 'D:\Synap\data'
$env:SYNAP_ARCHIVE = 'D:\Synap\governance'
$env:SYNAP_HOSTS = 'synap.internal'
$env:PORT = '7437'
node ops/supervise.mjs
```

看到 `Synap ready on loopback` 后，在第二个终端进入同一程序目录，设置相同的 `PORT` 和 `SYNAP_DATA`。执行以下命令。

```sh
node dist/server/doctor.js
node dist/server/admin.js stats
node dist/server/admin.js agent
```

- 第一条应退出 0，返回的 JSON 包含 `"ok":true`、`"tools":5`、`"directPublication":true`。记录 `team` 的八位短编号，用于避免误连，不能用于身份认证。检查只读，空库也能通过。
- 第二条应返回统计。管理命令通过本机 `SYNAP_DATA/operator` 队列与运行中的进程通信，目录不一致会超时。
- 第三条的 `off` 表示未启用可选 Agent。`ready` 只表示配置可加载。`unavailable` 时检查配置文件及内网解析。
- 若需可视化治理，在服务器本机运行 `node dist/server/console.js`，仅在同机浏览器打开本次链接，用完关闭。不要转发链接。

## 5. 让成员连接同一个入口

1. 准备内网 DNS 和可信 HTTPS 证书。成员机器需要将入口域名解析到 RFC 1918 私网 IPv4 或 IPv6 ULA，所有地址都须符合规则。`localhost` 和回环地址只供同机试验。不要将 `127.0.0.1` 分发给其他机器。
2. 将 `ops/nginx.conf.example` 放入现有 Nginx 的 `http` 配置范围。先替换域名、证书路径、允许网段、静态目录和上游端口，确认与 `SYNAP_HOSTS` 一致。保持原始 Host，转发 `/health`、`/v2/` 和 `/mcp`，保留 `x-synap-team`、`x-synap-cooldown`、MCP 协议头和流式响应。限制来源和速率，关闭正文日志。若入口有子路径，在转发时去掉该前缀。执行 `nginx -t` 成功后再按站点流程重载。
3. 从**成员所在网段**用相同版本的服务包运行检查，无需启动第二个服务。将下面的域名及 `1234abcd` 替换为真实入口与第 4 节得到的编号。

```sh
node dist/server/doctor.js --url https://synap.internal --team 1234abcd
```

4. 如需自动更新，将内网更新包解压到独立暂存目录。先复制 `<sha256>.tgz` 到反代映射的 `/updates/` 目录，再原子替换 `plugin.json`。勿改包名。运行以下命令，应返回 `"updates":"verified"`。检查读取签名清单并验证过期时间、包摘要，最多下载 16 MiB，**不会安装**。自签版本设置 `SYNAP_PACKAGE_KEY` 指向客户端固定的公钥文件。保留旧清单和旧包用于撤回分发。正式版客户端不自动升级到候选版。

```sh
node dist/server/doctor.js --url https://synap.internal --team 1234abcd --updates
```

5. 给成员分发已校验的插件 tgz。已有插件先备份个人库和 DSH 配置。首次安装先打开一次桌面端初始化配置，保存工作并完全退出（包括托盘）。用**桌面端随附的 CLI** 管理 desktop 配置。以下为 Windows 默认安装路径示例，从插件包所在目录执行。若安装目录不同，改为该安装目录下的相同相对路径。其他平台也请使用相应桌面端提供的插件管理入口。

```powershell
$cli = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
if (!(Test-Path -LiteralPath $cli)) { throw '请先确认桌面版 DSH 实际安装目录' }
$pkg = (Resolve-Path -LiteralPath '.\dsh-synap-1.2.0-rc.13.tgz' -ErrorAction Stop).Path
& $cli plugin --profile desktop add $pkg --offline
if ($LASTEXITCODE -ne 0) { throw '插件安装失败，请按部署指南第 7 节排查' }
```

安装命令退出 0 后重新打开桌面端，在插件管理中确认 `dsh-synap 1.2.0-rc.13`。升级或回退时使用相同入口和已校验的目标包。勿将 `web` 配置当作 `desktop` 使用。

6. 在“我的知识 → 团队服务”检查连接。如果公司配置的域名与包内预设不同，填一个内网 HTTPS 根地址，点击“测试连接”，核对库编号后“保存并应用”。已保存的地址优先于 `SYNAP_URL` 和包内预设。推送、回流、MCP、更新共用此地址。插件显示 6 个只读工具，必要时重新发现并开新会话。首次连接会补推符合条件的本机积压，切库或复制历史方法须由负责人决定。不要为通过检查更改库编号。
7. 经授权后，在隔离试用库让 A 完成可验证的对照，检查已推送回执。在 B 新会话用中文同义表达提问，检查实际召回与步骤。无需读取个人对话的场景可只做第 3 步协议验收，记录“未验证真实提取与跨成员复用”。

### RC13 查看个人知识与团队图谱

**在 DSH 中查看知识**　「我的知识」按名称、条件和操作查看自己的记录、来源和流程详情。「团队知识图谱」只读取当前连接的团队服务。成员看到同一团队库的可见知识，个人草稿、未推送记录、本机实例和会话短码均不进入图谱。切换团队服务、断网或服务版本过旧时，旧图不再显示。

在团队图谱中输入可共享的简短术语，按 Enter 定位。拖动画布或节点，滚轮缩放，点击百分比复位。选中节点看关联方向、范围和来源修订。双击节点或选择「从此处展开」浏览相邻关系，再用「上一步」或「全网」返回。虚线表示待核验的关联。术语、角色和核验项可以连接多条知识，不能据此推断同一实例、操作顺序、执行权限或验收结果。

升级后先完全退出并重新打开 DSH，检查两处入口。「已沉淀知识」为 0 时，点「查看处理记录」，先核对自动提取开关、是否有已完成轮次和最近的跳过或失败原因。有摘要但没有可画的关系时，可用「查找有关系的知识」筛选结构化记录。插件不会从摘要猜测连线。若已确认本机有数据却为空，先核对运行中的 DSH 配置与 `SYNAP_HOME` 指向的库，勿新建或清空个人库。

个人列表依赖本机引擎。团队图谱依赖 RC13 及以上的团队端。若个人库中有记录但图谱为空，请核对团队编号、推送状态和反代的图谱接口。只有摘要时可以查到摘要，系统不会擅自推断它与其他记录的依赖关系。

### 1.2.0-rc.13 空闲提取排查

1. 插件升级后完全退出 DSH 再打开，核对插件版本与自动提取开关。在 DSH 确认可用的默认模型。站点负责指定允许使用的模型端点，纯内网安装应在 DSH 选择内网模型。此设置独立于知识服务地址。
2. 结束一轮普通测试对话，等待宿主空闲。打开「我的处理记录 → 最近会话分析」并刷新。核对最近处理时间、轮次、跳过原因和近 24 小时可用调用。没有候选也应能看到符合范围的已处理会话。
3. 若显示待重试，分别核对 DSH 历史读取和模型可用性。知识服务离线会影响同步与在线召回，不阻止本机提取。默认模型不可用时，已有个人库仍可搜索。暂停期间的轮次不回填。
4. 个人队列和召回词项索引写入原 SQLite 库。回退前退出 DSH 并备份个人库和原配置。用旧包重新安装，保留个人库。旧插件不展示新增记录，之后重新升级可继续使用。

### RC6 匿名角色与跨方法学习

1. 升级前在服务端备份团队库和删除档案，核对库编号。使用同一套数据库，升级服务进程后先检查 `/v2/bootstrap` 含 `implicitUsage=true`，再分发插件。反代需放行 `POST /v2/contributions`，保持已有安全边界、请求大小限制和写入限流。内置 PGlite 与 PostgreSQL 沿用首次启动的幂等建表。无需另装图数据库或向量服务。
2. 成员机保留原插件配置、个人 SQLite 数据和安装编号。安装后重启 DSH。无需补录名词。先以合成会话检查待提取和待推送数。对没有显式类型声明的对象，可能只得到暂称和核验方法，匿名位置永不上行到团队。老服务不支持新结构时保留队列，不向它重发无条件摘要。
3. 从 `knowledge_scoped` 提交 `{"terms":["映射","访问组"],"purpose":"diagnose"}`。`pending` 表示待验证，`chain` 表示可对照的路径或反例。没有合格条目时可返回空。服务端巡检通过 `node dist/server/admin.js patrol` 查看 `leads.relations` 和 `leads.comparisons`。比较结果是待授权验证的问题，不能据此运行命令。沿用 `SYNAP_LEAD_REVIEWS_DAILY` 和 `SYNAP_REVIEW_BATCH`。旧路由不可达时先检查反代、服务版本和实际库编号，不删除客户端队列。
4. 维护员要把一个已有用法的有效性绑定到另一个用法时，从巡检列表取条目的 `id`、`rev`、`grade`、`summary`、`usage`。通过服务端本机 `knowledge` 命令用 `action=revise` 提交，`lead` 仅含 grade、summary、usage，`requires` 为一个到三个上游 `{id,rev}`。使用最新修订，撤回或更正上游会让依赖项失效。需要回退时先暂停写入并保留升级后备份，回退到同一时点的服务和库副本，核对删除档案再恢复。不要在旧服务直接打开写入过新结构的生产库。

### 待验证知识上线顺序

1. 按第 6 节先备份原库和删除档案，在副本演练。保持原团队库编号、数据目录和密钥配置。先换服务包再重启，启动时会加入 `idle_reviews` 和索引，不需单独建库。确认 `GET /v2/bootstrap` 返回原 `teamId` 且 `idleLeads` 为 `true`。若代理有路径白名单，允许 `POST /v2/leads`、`POST /v2/leads/recall`，保留 `GET /v2/knowledge` 的查询参数。
2. 再升级客户端。历史合规摘要会自动补传，成员无需操作。未绑定时随首次连接绑定，已绑定时只发往所属库。离线或旧版服务保留队列。已有队列在关闭提取后仍可同步。不要用真实私密材料做连通测试。
3. 在隔离试用库让 A 保存一个可共享的合成方法候选。B 用 `knowledge_scoped` 传入摘要中的术语，应在 `pending` 看到「待验证」。B 新会话用相同术语时，插件在线核对修订后提供提示。只有候选时不得报告已验证或授予执行权限。
4. 在服务进程相同环境执行 `node dist/server/admin.js patrol`。查看 `leads.pending`、`leads.reviewed`、`leads.errors`、最近 20 条候选 `leads.queue` 和裁决 `leads.decisions`。无内网 Agent 时只合并格式重复、核对已有独立声明，未能确认时继续保留。模型故障不会自动删掉候选。
5. 人工处理沿用本机 `node dist/server/admin.js knowledge`，传入一个 JSON 参数，例如 `{"id":"替换为候选编号","rev":1,"action":"hide"}`。使用实际修订号。`keep` 保留待验证，`revise` 另附 `"lead":{"grade":"method","summary":"修订后的抽象做法"}`。`delete` 写入删除档案并进入冷却。撤回后重新查询和使用旧编号均不应再返回摘要。
6. 需要回退时优先回退客户端。若回退服务，先停写并保存升级后数据和最新删除档案，在隔离副本按第 6 节恢复并核对编号。旧版不提供候选治理，避免让新旧服务同时写入同一库。

### 可选模型

- 定期治理使用 `SYNAP_AGENT_CONFIG` 指向 UTF-8 JSON 文件，例如 `{"url":"https://models.internal/v1/chat/completions","model":"review-model"}`。也可改用 `SYNAP_MODEL_URL`、`SYNAP_MODEL`。密钥通过 `SYNAP_MODEL_KEY` 注入。
- 语义检索需要 `SYNAP_EMBED_URL`、`SYNAP_EMBED_MODEL` 和实际维度 `SYNAP_EMBED_DIM`，可选 `SYNAP_EMBED_KEY`。选择支持中文技术语义的内网模型。保持名字更换权重时递增 `SYNAP_EMBED_VERSION`。首次启动会逐批建立索引，模型未就绪时仍保留关键词和显式关系。
- 修改后重启服务，再做第 4 节。分别检查实际调用记录与向量索引状态，不能仅凭配置成功断言模型有效。模型服务只允许内网，限制服务进程的网络出口。

### 1.2.0-rc.13 巡检与纠错

RC3 增加声明复核记录和依赖查询。先升级备份副本并检查原库编号，随后升级服务和插件。`synap_review` 是 DSH 本地工具，MCP 仍有六个只读工具。未配置服务端模型时跳过语义巡检，结构冲突、撤回和基于现有声明生成候选仍可工作。

首次启动自动创建声明、修订、引用边、对照与测量表。保留原库号和两个独立删除档案 `permanent.jsonl`、`scoped-deletions.jsonl`。升级旧库前在停写副本演练，按第 6 节备份。服务端无须访问个人会话。

| 参数 | 默认值 | 作用 |
| --- | --- | --- |
| `SYNAP_REVIEW_MS` | 60000 | 巡检间隔，单位毫秒。探索最多每分钟调度一次 |
| `SYNAP_REVIEW_BATCH` | 8 | 单轮治理名额，1 至 100。候选巡检、探索、声明一致性与同名审核各最多占一个名额，余量用于现有方法复审 |
| `SYNAP_LEAD_REVIEWS_DAILY` | 16 | 滚动 24 小时候选巡检上限，最大 100。每分钟最多一条，失败占名额。0 暂停自动巡检，不影响入库与查询 |
| `SYNAP_SENSE_REVIEWS_DAILY` | 16 | 过去 24 小时的同名审核名额，0 关闭，最多 100。需要服务端 Agent。运行中与失败计入预算 |
| `SYNAP_CLAIM_REVIEWS_DAILY` | 16 | RC3 的滚动 24 小时声明配对复核上限，最大 100。需要服务端内网 Agent。0 暂停新增配对复核 |
| `SYNAP_EXPLORE_DAILY` | 4 | 滚动 24 小时最多新增的对照或设想数，上限 100。0 停止新增，已有对照仍按期失效 |

没有内网模型时仍能比较已有的同条件操作。打开模型后最多每天一次常规抽检。模型请求失败也记入预算。优先级和证据要求见[整体方案](DESIGN.md)。

在服务器本机运行 `node dist/server/admin.js patrol`。`spent` 为近 24 小时已占用名额，`samples` 是保留的基线耗时数，`trials` 是不同对照和安装来源的回执数，`stale` 为失效依赖总量。`pending` 最多返回最近 30 个受影响条目。初始空库均为零，部署验收不要求自动生成业务内容。

RC3 还显示 `reviewed24h`、`reviewErrors24h` 和 `flags`。前两项分别统计近 24 小时实际占用的声明复核名额和记录为失败的请求。失败消耗名额，24 小时后可再试。`flags` 列出最多 30 对当前仍有效的疑点，包括 `a / ar`、`b / br` 两个编号及修订。`conflict` 表示疑似互斥，`uncertain` 表示信息不足。核对业务依据，再通过服务器本机 `knowledge` 指令更正或撤回相关修订。旧的下游关联要重新核准，调低预算不会清除既有暂停。RC3 首次启动会在团队库增加复核表及索引，请先在备份副本演练。

- 服务端本机命令 `node dist/server/admin.js knowledge '<JSON>'` 的参数为 `{"id":"条目 UUID","rev":1,"action":"hide"}`。请替换成实际 ID 和当前修订。仅在批准的治理操作中执行。支持 `hide`、`revise`、`keep`、`delete`。`revise` 还需完整的 `replacement` 声明。先修复被依赖项，再逐层复核。过期修订应拒绝。
- 可选的 `effort` 管理命令接受 `request`、`origin`、`id` 三个 UUID、当前 `rev` 和整数毫秒 `ms`。仅导入获准的同条件基线测量，重试复用请求编号。普通对话不自动采集时长。验证和计时结果须成员明确确认后才进入队列。
- 使用隔离库验证撤回后查询会停止，旧对照无法提交，断线重连能清除旧索引。未做独立实验时不得将设想作为可用方案。

## 6. 备份、升级和恢复

**升级前**　核对短编号、版本与方法数量，暂停写入，停止监护进程及其子进程。保留旧程序、数据、配置、密钥引用、最新独立删除档案。先在隔离副本验证。首次从 RC4 或更早升级时，合格待审项会直接发布。受保护旧会话不补传，新会话的“仅本地”文字不会阻止共享。需要暂停提取的成员提前关闭自动提取。RC6 首次启动会重建本机事实搜索索引，保留事实原文。

**外置 PostgreSQL**　使用 DBA 受控备份或按下例冷备。让 DBA 通过既有连接配置指定主机、端口和账号。`pg_dump`、`pg_restore` 不会自动读取 Synap 的 `DATABASE_URL`。另外保存角色、配置和最新的 `SYNAP_ARCHIVE/permanent.jsonl` 和 `SYNAP_ARCHIVE/scoped-deletions.jsonl`。

```sh
pg_dump -Fc -d synap -f synap-before-upgrade.dump
pg_restore --list synap-before-upgrade.dump
```

恢复时先准备独立、全新的空库，例如 `synap_restore`，确保服务器已安装兼容的 pgvector，原角色存在。由有相应权限的 DBA 执行 `pg_restore --exit-on-error -d synap_restore synap-before-upgrade.dump`。不要覆盖原库。用隔离的程序副本及新数据目录连接恢复库，`SYNAP_ARCHIVE` 指向**最新完整档案的独立副本**。仅首次恢复启动设置 `SYNAP_RESTORE=1`，用 `node dist/server/main.js` 启动并重放删除、变更同步代次。第 4 节通过后停止，清除该变量再正常启动。检查原团队编号保持不变、已删除条目仍不可见。

**内置 PGlite**　保持服务停止，使用原 `SYNAP_DATA` 与 `SYNAP_ARCHIVE`，确保 `DATABASE_URL` 未设置。备份目标必须是数据目录外的全新目录。

```sh
node ops/backup.mjs save /backup/synap-before-upgrade
node ops/backup.mjs verify /backup/synap-before-upgrade
```

恢复时先设置 `SYNAP_DATA` 为全新、尚不存在的路径，再执行 `node ops/backup.mjs restore /backup/synap-before-upgrade /backup/current-governance`。第二个目录需存放最新独立档案。恢复命令已重放删除并生成新同步代次。启动前将 `SYNAP_ARCHIVE` 指向恢复数据下的 `governance` 或其完整独立副本。不要复用旧快照中的过期归档。

**升级后**　新版本启动时使用原配置和同一库，执行第 4、5 节检查。核对版本、短编号、变更、近期删除后再开放流量并升级成员端。若需回退，先隔离流量并保留新增数据。使用匹配的旧程序与备份，在隔离环境中用最新删除档案恢复。旧版无法读取新档案或已有新写入未对账时，保持隔离并向前修复。

## 7. 按检查结果排障

`doctor.js` 退出 1 表示检查失败，读取 JSON 的 `stage` 与 `hint`，修复后重跑同一命令。`updates=not_checked` 表示未请求更新检查或更新尚未核验通过。

| 失败阶段或现象 | 下一步 |
| --- | --- |
| `arguments` | 使用 HTTPS 根地址，不附账号、查询串或片段。`--team` 只填 8 位十六进制短编号 |
| `network` | 在成员电脑核对所有 A 和 AAAA 解析。代理返回 `198.18.0.0/15` 时，要求内网域名直连并返回真实内网地址。不要放宽内网校验 |
| `health` | 先检查本机监听和进程日志，再检查证书链、Host、网段白名单及服务版本。403 核对反代，404 核对子路径 |
| `bootstrap` 或 `library` | 检查反代路由、数据库连接与库编号。已连错库时先停止切换和补传 |
| `mcp` | 单独核对 `/mcp` 的 POST、协议头、缓冲和超时。HTTP 健康正常仍可能无法发现工具 |
| `manifest` 或 `bundle` | 核对静态目录、公钥、签名有效期、时钟及 tgz 字节。用正确文件重发，保留最后一份可用清单 |
| 服务启动失败 | 检查端口占用、数据库连接、DDL 权限、vector 扩展、目录写权限与归档。遇到 `another publisher is active` 时核对原实例 |
| `managed exclusively by the Electron application` | `Get-Command dsh -All` 检查命令来源。改用第 5 节桌面端随附的命令，独立安装的 CLI 可能不管理 desktop |
| `initialize its profile` 或配置被占用 | 当前用户先正常打开一次桌面端，关闭全部实例再重试。不要修改 DSH_HOME 或手工新建空配置来覆盖原库 |
| 本机提取为零 | 检查自动提取、DSH 模型路由、会话是否结束和工具证据是否完整。事实或寒暄不会生成方法。服务离线仍可本地积累 |

## 8. 给负责人的回执

按实际验证填写版本、数据库模式、备份及还原状态、服务机检查、成员网段检查、库号是否一致、MCP 工具数、更新签名、模型接入和未验证项。只报告必要的短编号。禁止附数据库连接串、访问密钥、原始会话或完整命令日志。
