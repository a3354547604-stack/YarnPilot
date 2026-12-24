# 06 API 接口文档

按功能查找基础接口，再结合文首的版本增量查看字段和限制。

| 功能 | 基础接口 | 相关变化 |
|---|---|---|
| 连接与监控 | [连接设置](#v01-alpha3-已实现的单连接设置) · [实时快照](#v010-已实现的实时快照) | [连接与提交保护](#v05-连接与提交保护) |
| 文件和作业 | [作业接口](#v020-作业接口) | [文件操作](#v051-alpha9--文件接口) · [目录分页](#v051-alpha12--文件分页) · [作业耗时](#v051-alpha13--作业耗时) |
| 性能实验 | [实验](#v030-alpha1-性能实验) · [多轮](#v030-alpha2-多轮增量) | [环境检查](#v051-alpha14--实验和优化响应增量) · [并发与核对](#v051-alpha15--并发与核对) |
| 结果与优化 | [分析](#v040-alpha1-真实实验分析) · [报告](#v040-alpha2-离线报告) | [自动优化](#v05-并发优化) · [HBase 指标](#v030-beta2-hbase-指标) |

文末「主要资源」及交互示例包含候选设计。接入 v0.5.1 时请核对上表对应的已实现接口和[服务端代码](../../server/src/main/java/dev/yarnpilot)。

## v0.5.1-alpha.15 · 并发与核对

- `GET /api/v1/work/experiments/{id}/capacity` 验证当前配置与计划绑定一致后读取队列。queueMB、requestMB、slots 均可空。按队列上限除以单个 AM 取整申请值向下取整，未扣当前已用额度。混合 Hive 或缺少参数不猜测。inputs[] 包含 template、rows、skipped、units（词数或有效记录数）、cents（订单金额，分）。此请求不启动作业。
- 详情 rounds[].peakLaunchedJobs 为按应用区间计算的作业峰值，缺测为 null。基准 base.amLimitMB 从已记录的容量信息派生。samples 中 amBlocked 只记录当次明确的 AM 限制。详见[数据库](05-数据库设计.md)。
- report.checks 的 inputs 是与冻结输入一致并成功运行的核对数，outputs 是其中也与预期输出匹配的数量。amBlockedRounds 是有明确 AM 受限样本的零基轮次，显示时从 1 起算。原 validation 仍兼容，输出数不能单独决定比较或推荐。HTML、JSON、CSV 增加相应事实项，不导出原始调度诊断。

## v0.5.1-alpha.14 · 实验和优化响应增量

沿用 `/api/v1/work` 的实验详情、报告及优化详情。无新提交参数。`environment.requested` 为本次请求时刻，历史可空。`environment.rounds[]` 按零基索引记录检查状态。等待中批次尚未结束，当前检查的 `admitted` 为空，不应当成已提交作业。

| 字段 | 语义 |
|---|---|
| index、policy、streak、window | 轮序、samples / intervalMs / timeoutMs、连续有效数及对应读数 |
| since、last、admitted、releaseMs | 开始检查、最新起点检查、放行时刻和等到空闲的毫秒数。前三项为 ISO 时间，放行前用 last−since 展示已等待。 |
| first、current、observation | 首读、起点检查最新值、运行中保留的异常或最后读数。含 load、base、submitted（集群累计提交数）、containers、队列及可用资源。缺测值为 null。 |
| reason、checked、checks、interference、sealed | 等待原因、运行检查时刻及次数、首次干扰原因、收尾时刻 |

实验详情新增 `comparable`，轮次 `launchOverlap` 为空表示不适用或无法确认。报告 `validation.complete` 表示计划执行证据完整，`grade` 取 COMPARABLE、OBSERVATION、INCOMPLETE、INVALID。须使用 `validation.comparable` 控制比较，不能只看 SUCCEEDED 或 MATCHED。不可比时保留逐轮观测，汇总加速比为空。优化缺少证据时不返回可采用的胜者。

ENV_TIMEOUT 为放行超时，区别于 ROUND_TIMEOUT 和 TOTAL_TIMEOUT。ENV_MISMATCH 表示基准不同，ENV_GAP 表示过程检查缺口，ENV_ACTIVITY 表示提交计数不符，ENV_UNKNOWN 表示无法确认，ENV_LEGACY 表示历史未采集，LOAD_CHANGED 表示已有起点值不同。判据见[决策 006](../decisions/006-实验环境与结论可信度.md)。

## v0.5.1-alpha.13 · 作业耗时

`GET /api/v1/work/runs/{id}/timing` 返回 `{run,input,scope,cleanupState}`，未找到或非当前连接返回 RUN_MISSING。run 包含 elapsedMs、yarnMs、outsideMs、launchWaitMs 和可选 trace。trace.stages 的键为 dispatch、pre、engine、submit、read、post、verify、Map、Reduce，单位毫秒。trace.events 含 at、state、issue。input 为[副本计时](05-数据库设计.md)或 null，scope 为 run、experiment、optimization 或 null，清理异步完成后可重新查询。

`GET /api/v1/work/experiments/{id}/report` 的 `perJob[].observations[].breakdown` 与上述 run 同结构，未提交时为 null。详见[指标说明](../decisions/005-作业耗时口径.md)。

## v0.5.1-alpha.12 · 文件分页

`GET /api/v1/work/files?path=inputs&limit=200&cursor=` 返回 `{items,next}`，首次留空，续页 URL 编码传回 next，null 表示结束。limit 为 1–500 的上限，过滤后可为空，以 next 为准。目录 inode、修改时间、子项数或工作区不符时返回 DIRECTORY_CHANGED，刷新第一页。游标不提供快照或写权限，文件选择 ID 是不透明字符串。省略 cursor 仍是原 offset 数组接口。

## alpha.11 · GET /api/v1/work/storage

发送 `X-YarnPilot: 1` 与 `X-YarnPilot-Client`（当前客户端 checked）。无路径参数，不接受指定工作区。客户端过期或中途切换返回 SOURCE_CHANGED，同时盘点返回 CLIENT_BUSY。

| 响应字段 | 说明 |
| --- | --- |
| at、capacity、remaining | 采集完成时间、集群容量和剩余字节。不可读取时容量字段为空。 |
| sizes | 相对路径映射。`.` 为工作区。logical、space、files、directories、namesQuota、spaceQuota、modified、inode。配额 -1 为未设置，inode 为可用的临时文件身份字符串或 -。 |
| issues | 读取不完整的位置与原因，包括 DENIED、UNAVAILABLE、LINK、LIMIT、MISSING、CAPACITY。全局或记录截断使用 @ 前缀。 |
| temporary | path、state、reason、attempts、reference、name、runId、localBytes。LOCAL 为本机对象，localBytes 不计入 HDFS。 |
| outputs | id、name、template、path、batch、state、ended。未匹配时 id 为空，不能构造历史跳转。 |
| availability | 相关路径的 PRESENT、MISSING 或 UNKNOWN。未列入不表示不存在。 |

此接口不触发任何恢复或清理。[扫描边界](../decisions/004-只读存储盘点.md)

## alpha.10 · 兼容增量

路径仍相对 `/api/v1/work`。原接口保留，以下差异优先。

- `GET /files` 与文件变更响应中的 meta.inode 可缺省，供服务端核对，界面按 meta.fileId 识别同一文件。更新后使用最新 id。expected 可为空。offset/limit 仍为完整列举后的切片，未提供可靠全目录总量。
- `POST /files/upload` 继续接受 kind 作为格式提示。保存成功不表示可核验。`POST /files/{id}/register` 接受 `{"kind":"words","template":"wordcount"}`，template 可省略。只对未关联或已经变化的文件核验后保存只读引用。错误格式不落库。
- `POST /reviews` 按本次 template 核验，已关联的新结构文件切换模板无需重复 register。BAD_FORMAT、INVALID_INPUT、TOO_MANY_GROUPS 或 UNVERIFIED_INPUT 需修改模板或输入。历史 plan 不变。
- 批次及运行的 issue 可为 INPUT_CHANGED 或 INPUT_UNVERIFIED，后者表示未能完成执行副本检查。失效结果不得渲染排名、加速比或建议。OPERATION_RECOVERY_REQUIRED 时暂停相关路径写入，参见[复核步骤](05-数据库设计.md)。

## v0.5.1-alpha.9 · 文件接口

路径相对 `/api/v1/work`。文件写入携带当前绑定的 `X-YarnPilot-Client`。新上传还要求 32 位小写十六进制 `Idempotency-Key`。同键同请求返回原操作回执，重复使用不同载荷拒绝。变更后使用响应中的新 id。旧版接口仍兼容读取，旧的版本目录只读。

| 请求 | 用途 |
| --- | --- |
| GET /files?path=inputs&offset=0&limit=200 | 工作区相对路径，允许 inputs、outputs、runs 及子目录。每页上限 500。GET /data 供作业选择已关联输入 |
| GET /files/{id}/preview 或 /download | 子目录文件传 dir。预览提供 busy 和可选 runId、runName。下载为字节流 |
| POST /files/upload?name=…&kind=… | application/octet-stream。重名返回 FILE_EXISTS。GET /files/conflict?name=… 查询占用与可写性，显式覆盖传 replace=原选择标记 |
| POST /files/generate-as | JSON 含 kind、rows、seed。可传 name、replace 和幂等键 |
| POST /files/{id}/rename 或 /register | JSON 分别为 name 或 kind。后者核对实际文件，只建立只读关联 |
| DELETE /files/{id}?confirm=… | confirm 必须等于 id。GET /files/{id}/usage 查询使用状态 |
| GET /files/migration-preview | COPY、CONFLICT、MISSING、CHANGED 或 CHECK，均不写入 |
| GET /runs/{id}/input-status | SAME、CHANGED、RENAMED、MISSING 或 UNAVAILABLE。currentId 仅在当前文件可核对时返回 |

工作请求冲突返回 HTTP 409。FILE_CHANGED 要刷新，FILE_IN_USE 等待任务终态，INPUT_CHANGED 需重新核对，OPERATION_RECOVERY_REQUIRED 先对账。HDFS_QUOTA、HDFS_CAPACITY 和 LOCAL_STAGING_FAILED 分别排查配额、可写数据节点及服务端暂存目录。

## v0.5.1-alpha.8 输入目录关联

沿用原有接口。浏览器将 `GET /api/v1/work/data/browse?path=inputs` 的目录名称与当前工作区 `GET /api/v1/work/data` 返回的完整 `id` 匹配。使用未经过搜索筛选的输入列表，只为匹配的目录添加展示名称。进入子目录仍用其真实相对路径。预览的完整路径和校验值来自 `GET /api/v1/work/data/{id}`，定位不触发写入。

## v0.5.1-alpha.6 前端调用约定

沿用原有接口、权限和数据结构。

- `POST /api/v1/work/data` 的 `name` 默认取本地文件名，允许上传前另填 HDFS 文件名。浏览器先检查非空、大小、文件名和 UTF-8 文本，服务端再次校验。成功后按响应 ID 选中版本，数据页无需再次请求整个列表。
- 版本列表、`GET /api/v1/work/data/{id}` 和 `GET /api/v1/work/data/browse?path=…` 独立重试，忽略已过时的选择和目录响应。删除时若返回 `IN_USE`，保留该版本，在预览区说明原因。
- `GET /api/v1/work/hbase` 返回的配置集群和实验来源匹配后才提供入口。对应记录为 `VERIFIED` 时可核对指标，其他状态引导查看同步进度。查看实验不触发补写。
- 切换页面、复用参数、继续或放弃草稿均不提交作业。优化参数经用户预览后按原幂等规则生成独立记录。连接未变更时表单回车只发起连接测试。

## v0.5.1-alpha.5 客户端检查与保存

`POST /api/v1/work/client/check` 仅探测客户端和集群，返回当次检查结果，不更新绑定版本。`PUT /api/v1/work/client` 使用原请求体，重新探测后保存。浏览器发送下列条件请求头，防止覆盖其他页面在检查期间做出的修改。

| 请求头 | 来源和约束 |
| --- | --- |
| `X-YarnPilot-Profile` | 当前已保存连接的 `id`。传入此值但不带客户端版本，表示页面预期当前没有绑定 |
| `X-YarnPilot-Client` | 已有客户端时携带当前已保存的 `checked` 原文，不能改用预检查结果的时间 |
| `X-YarnPilot-Cluster` | 已知目标集群编号时携带。优先使用刚确认的检查结果，重新探测必须得到同一编号 |

服务在探测前和写入锁内两次核对连接和绑定版本。条件不满足时返回 HTTP 409 和 `SOURCE_CHANGED`，不替换绑定。以上请求头用于并发核对，不能用于鉴权。旧调用者不传新增条件时沿用原有的就绪、连接和在途作业检查。

未绑定客户端时允许按当前连接读取运行、实验、分析及优化历史。HDFS 文件和 HBase 指标仍依赖有效客户端。已有的停用接口及进行中任务保护保持不变。

## v0.5.1-alpha.4 应用关联

`GET /api/v1/clusters/{id}/overview` 中的 `applications[].name` 保留原值。新增可空字段 `applications[].run`，仅包含本机运行 `id` 和作业 `name` 两个字符串。旧响应缺省时按未关联处理。

仅在 `yp-<运行 ID>` 能定位本机运行、连接 ID 与集群 ID 一致、YARN 应用名称与标签及用户通过原有跟踪校验、该应用 ID 已记入运行快照时返回关联。其他情况返回 `null`。监控先于跟踪器看到应用时暂时显示原名，后续采样可补齐。多个应用可以关联同一运行。无额外集群请求，无日志、路径或执行凭据进入该字段。

## v0.5.1-alpha.2 运行来源

`GET /api/v1/work/runs?includeOrigin=true` 保留当前连接的列表顺序和原字段，每条记录额外带有 `origin`。单次作业为 null，批量作业的对象如下。

| 字段 | 含义 |
| --- | --- |
| kind | EXPERIMENT 或 OPTIMIZATION |
| experiment、name | 实验 ID、实验名称 |
| optimization | 优化 ID，实验对照轮为 null |
| round | 从 1 开始的运行轮序号。实验奇数轮串行，偶数轮并发。优化包含复测轮 |
| limit | 该轮允许同时运行的最大作业数 |

省略参数或指定 false 时返回原结构。该查询只使用本机保存的调度编号和客户端快照，不访问集群。页面按来源决定停止入口，已有停止接口及调度规则不变。核对过期后重新请求 `POST /reviews`，用户再次确认后才调用 `POST /runs/{id}`。

## v0.5.1-alpha.1 交互与请求

沿用 v0.5.0 的路径、请求头和响应结构。模板或实验行内添加输入复用 `POST /api/v1/work/data` 和 `POST /api/v1/work/data/generate`。写入后的选择取响应中的版本 ID。返回编辑页用 `GET /api/v1/work/data` 复核版本，不触发执行。修改优化参数只改变前端编辑状态，再次预览按新幂等键创建记录。查看证据、取消窗口和切页均不隐式提交作业。

## v0.5 并发优化

下表路径相对于 `/api/v1/work/optimizations`。沿用本机同源要求和写请求头 `X-YarnPilot: 1`。实验列表增加 `optimizing`，用于定位活动搜索。历史与版本按源实验所属连接隔离。

| 方法及路径 | 行为 |
|---|---|
| GET ?experiment={id} | 返回 items、versions 和 activeExperiment。items 包含 search、candidates、verdict 与各轮 runs |
| GET /{id} | 读取单次优化，未完成、预算耗尽、取消或单轮复跑时 verdict 为空 |
| POST 根路径 | 预览并保存，需 32 位小写十六进制 Idempotency-Key 和当前 X-YarnPilot-Client。相同参数重用幂等键返回现有记录，不启动执行 |
| POST /{id}/start | 明确确认，核对已保存的客户端、输入和版本。重复调用返回原记录。开始后不可改参数 |
| POST /{id}/stop | 持久化停止意图，停止新投递，取消在途作业并核实终态 |
| POST /{id}/versions | 请求体含 revision 和 restore。采用建议时 restore 为空，恢复时填写历史版本号并使用对应搜索编号。只追加版本，无提交 |

预览请求示例，experiment 应换成当前客户端上已核验的实验编号。首次 revision 为 0，此后为现有版本总数。replay 指定已有版本时仅运行一轮，使用该版本的并发数。

```json
{
  "experiment": "experiment-id", "revision": 0, "replay": null,
  "rules": {
    "candidates": [1, 2], "baseline": 1, "goal": "BATCH",
    "repeats": 2, "deadlineSeconds": null, "timeoutSeconds": 300,
    "totalSeconds": 1800, "maxRounds": 6, "thresholdPercent": 5
  }
}
```

alpha.15 新建和复跑用 `BATCH`，单项时限为空。没有 `critical` 的方案若请求 `CRITICAL` 或单项时限，返回 `BAD_SEARCH`。旧方案的历史评分仍按原规则回读。并发数为 1 至作业数，至少两档且包含基线。重复 2 至 5 次，单轮时限与可选关键时限为 1 至 86400 秒，总时限为 1 至 604800 秒，最多轮数为候选数乘重复数再加 2，收益阈值为 0 至 50 的整数百分比。冲突返回 409。BAD_CANDIDATES、BAD_SEARCH、BAD_DEADLINE 表示参数无效。NEED_VERIFIED、POLICY_CHANGED、NOT_RECOMMENDED、SOURCE_CHANGED、INPUT_CHANGED、EXPERIMENT_ACTIVE、RUN_ACTIVE 分别表示缺核验、版本过期、无有效建议、客户端变化、数据变化、工作区占用和仍有在途作业。

## v0.5 连接与提交保护

当前连接下有未结束的单次作业时，切换 ResourceManager 根地址、清除连接、重新保存客户端、停用客户端和启动优化均被拒绝，返回 HTTP 409 与 `RUN_ACTIVE`。同地址重命名不受影响。实验或自动优化尚未结束时优先返回 `EXPERIMENT_ACTIVE`。确认单次作业时再次检查绑定，若已变化则返回 `SOURCE_CHANGED`。

本机执行程序未能启动时返回 `CLIENT_START_FAILED`。新提交的作业若明确未交给客户端即失败，可以进入终态。进程启动后通信中断的作业继续核实回执，不能推断未提交。原有响应结构不变。

## v0.4.1 停用作业客户端

`DELETE /api/v1/work/client` 需要 `X-YarnPilot: 1` 与 `X-YarnPilot-Client`（当前绑定的 checked 原文）。成功返回 `{"enabled":false}`，保留监控连接。无绑定、版本变化、存在在途作业或实验时返回 409，分别为 SETUP_REQUIRED、SOURCE_CHANGED、RUN_ACTIVE、EXPERIMENT_ACTIVE。能力清单沿用保存的连接检查、工作区探测与 HBase 配置，无额外作业。

## v0.4.0-rc.1 本地诊断

浏览器从既有 `GET /api/v1/work/runs` 的选中记录读取 `state`、`issue`、`apps`、`log`、`submitted` 和 `ended`，按[诊断规则](../product/03-功能规格说明书.md#6-ai-与本地诊断r10r11)显示提示。切换记录后按新快照计算。展开证据不发请求，不新增诊断路由、模型调用或写操作。客户端日志详情仍是本机原文。

可选实验脚本独立读取 YARN nodes 与 scheduler、NameNode 的 NameNodeInfo JMX 和 HBase REST 的 `/status/cluster`。参数、适用范围及退出码见[实验说明](../../lab/README.md#多节点实验前的只读检查)。

## v0.4.0-alpha.2 离线报告

沿用 `GET /api/v1/work/experiments/{id}/report` 的 history / v1 JSON 合同。用户选择「导出与复跑对照」后由浏览器将当前实验快照和报告投影到白名单字段，选对照时多读一份报告。界面检查实验编号、固定位置、输入摘要和版本、应用顺序、运行编号与时间。快照错位、缺少证据位置或对照读取失败时停止导出，不能悄悄变成单份报告。生成文件本身没有远程请求，不改变作业或 HBase 状态。

本机原始接口含关联编号，不能直接作分享文件。HTML、CSV、JSON 文件只在本机下载。后文规划的格式参数没有在服务端实现。文件定义见[数据设计](05-数据库设计.md)。

## v0.4.0-alpha.1 真实实验分析

`GET /api/v1/work/experiments/{id}/report` 只读当前连接下已结束的实验，返回 JSON。找不到或归属不符返回 HTTP 409 和 `PLAN_MISSING`，未开始或进行中返回 HTTP 409 和 `REPORT_NOT_READY`。报告仅使用本机持久化证据，不重新请求集群或调用模型。此版仅提供本机分析。

| 字段 | 口径 |
|---|---|
| experiment、state、source、formula | 实验编号、终态、history、v1 |
| conditions | 集群编号、队列、关键模板、并发上限、组数、预算、关键时限（秒，可空）、全实验起点负载比较 |
| validation | comparable 决定是否展示比较。verified 与 planned 按逻辑作业计数。reasons 列出失效原因，如 INPUT_CHANGED、APP_MISMATCH、OUTPUT_MISMATCH |
| summary | total 和 critical 分别为整批及关键交付的 A、B 比较。speedup 为整批 A/B，reduction 为 1−B/A 的小数值 |
| rounds | 从 0 起，按 1A、1B、2A、2B 顺序给出 index、limit、total、critical、onTime、load、resources。时限只约束关键作业 |
| perJob | 固定模板和输入版本、摘要、行数、关键标志，三种时间比较和各轮 observations。每项观测含 ref、times、state、issue、outputRows |
| evidenceRefs | 通过 ref（如 R2-J4，轮和位置从 1 起）关联 round（从 0 起）、runId、applications、submittedMs、endedMs。时间戳为 Unix 毫秒。未提交时编号和时间戳为空，outputRows 为记录中的输出行数，不代表已核对 |
| missingMetrics | LOAD、NO_SAMPLES、CLUSTER、QUEUE、TRUNCATED、GAPS 等资源缺失标识，详见各轮 reasons。资源缺测不抹去可验证的时间差 |

时间对象含 value、unit=ms、source=PLATFORM、estimated=false、reason。无值时 value 为 null。waitBeforeSubmit 为从首项提交到本项提交的间隔，duration 为本项结束减提交，delivery 为本项结束减本轮首项提交。各比较对象含 serial、parallel 两个独立中位数及 savedMs（A−B）。正值表示 B 更短，负值表示 B 更长。不可比时两侧 value、savedMs、speedup、reduction 均为 null，仍返回已有逐轮观测。

resources 返回 periodMs、points、truncated、gaps 和 cluster、queue。内存 memoryMB 与核数 vcores 独立取峰值，memoryPoints 和 corePoints 分别统计有效值。间隔超过 1.75 个周期或时钟异常记一次缺口，包括有采样的轮次首尾，截断时不推断开头。无采样时峰值为空并注明原因。

## v0.3.0-rc.1 按来源回读

`GET /api/v1/work/hbase/sources/{id}?scope=当前目标标识` 仅用于已核验的实验或单次运行。id 取同步记录的 id。按当前目标下已保存的完整键分批读取 HBase，每批最多 16 行，按平台提交时间升序返回 `{rows, truncated: false}`。一次实验中的 MR、Hive 和各轮应用均在其中。无需指定时间范围，不受范围扫描 100 行上限影响。

返回的每行都是此次网关读取的结果，结构同下方的范围查询。对比时要求全部行键、列和值及时间版本一致。没有对应的已核验任务或载荷返回 409 HB_UNVERIFIED。结果缺行、多行或不一致返回 HB_MISMATCH，网关失败返回对应的业务错误。请求不发起补写，不修改本机核验状态。

## v0.3.0-beta.2 HBase 指标

路径前缀为 `/api/v1/work/hbase`，依赖当前作业客户端。写请求和检查请求携带 `X-YarnPilot: 1`、`X-YarnPilot-Client: <checked>`，使用 JSON。scope 取当前配置的目标标识，防止旧页面误操作新目标。

| 请求 | 输入 | 结果 |
|---|---|---|
| GET 前缀本身 | 无 | config 未启用时为 null，另有 sources 和 tickets。只读本机存储 |
| POST /check | url 为 HTTP(S) 网关根地址 | version、jobs、samples、jobsReady、samplesReady，不建表 |
| PUT /config | url | 检查并补建缺表，返回 url、scope、cluster、version、since、paused。原地址保留原暂停状态 |
| POST /pause 或 /resume | scope | 暂停新批次或恢复，返回当前配置 |
| POST /queue | scope、id | 选择已结束的实验或单次作业。待发送和发送中返回已有 ticket，其他状态可重放 |
| GET /applications | scope、jobType 为 MR 或 HIVE、from、to | 以平台提交毫秒扫描 [from, to)，返回 rows，超过 100 行时 truncated 为 true，请缩小范围 |
| GET /application | scope、key | 对当前集群表按完整键 Get，返回 row、verification。井号应编码为 %23 |

source 包括 id、name、experiment、ended、rounds，后者是按轮分组的运行编号。ticket 及时间字段见[数据库设计](05-数据库设计.md)。行包括 key、毫秒版本 version 和以「列族:列名」为键的文本 cells。回读核验的 MATCH 为行和本机固定载荷一致，MISMATCH 为有载荷但不一致，UNKNOWN 为缺少本机载荷。只在完整读取成功后给出核验状态。

业务失败返回 409 和 code。HB_URL、HB_VERSION、HB_SCHEMA 分别表示地址、版本和表结构异常。HB_DENIED、HB_OFFLINE、HB_TIMEOUT、HB_HTTP、HB_RESPONSE 表示网关拒绝、不可达、超时、其他 HTTP 错误或非法响应。HB_KEY、HB_RANGE、HB_ROW_MISSING 标识行键、时间区间和缺行。发送时 HB_MISMATCH 或 HB_VERSION_CONFLICT 不能标记已验证。切换目标或客户端返回 SOURCE_CHANGED。

## v0.3.0-beta.1 资源历史

`GET /api/v1/work/experiments/{id}/samples?round=0` 返回当前连接下单轮的本地样本。round 为从 0 开始的必填整数，对应实验详情中的 rounds 下标。不存在或不属于当前连接的方案返回 409 PLAN_MISSING，越界返回 409 BAD_ROUND。

| 字段 | 说明 |
|---|---|
| experiment、round | 实验编号与轮次索引 |
| source | 本轮有在途作业时为 live，否则为 history。两者均来自真实采集 |
| now、periodMs | 服务器当前 Unix 毫秒和目标采样间隔 2000 毫秒 |
| points、truncated | 按写入顺序返回最近 1800 项以内的[采样明细](05-数据库设计.md)。有更早数据未返回时 truncated 为 true |
| reason | 有样本时为空字符串。未开始为 NOT_STARTED，等待首个读数为 WAITING，历史无样本为 NO_SAMPLES |

整次失败可见 SOURCE_CHANGED、CLOCK_CHANGE 和 ResourceManager 错误码。单项缺失可见 PARTIAL、QUEUE_MISSING、QUEUE_AMBIGUOUS、NO_MATCH、TERMINAL 或具体读取错误。无匹配应用与使用量为零分开处理。历史页面请求所选组的两轮，实验未结束时约每 2 秒刷新。接口不发起提交、停止或补采。

## v0.3.0-alpha.2 多轮增量

沿用下节路径、请求头和启动确认。保存实验时可在原有方案中加入以下字段。字段省略时兼容 alpha.1 的请求。

| 字段 | 单位与范围 | 默认 |
|---|---|---|
| repeats | 1 至 5 组，每组按 A、B 顺序执行 | 1 |
| budget | 逻辑作业数，最少 1，最多为任务数 × 2 × repeats | 完整计划提交数 |
| deadlineSeconds | 关键作业交付时限，1 至 86400 秒 | null，不判定 |

组数或预算越界返回 409 BAD_BUDGET。交付时限越界返回 409 BAD_DEADLINE。历史详情中的 rounds 按 1A、1B、2A、2B 排列，长度为 repeats 的两倍。used 是已入列的逻辑作业总数。达到预算且计划未完成时，等待在途终态后返回 BUDGET_EXHAUSTED。再次 start 不会重新执行。

- 每轮新增 onTime 和 load。关键作业成功且有时限时，以 criticalMs 小于等于 deadlineSeconds × 1000 为按时，否则超时。无法判定时为 null。超时与执行失败分别展示。
- load 包含 at（ISO 8601）、running、pending、allocatedMB、vcores、activeNodes、reason。采集值缺失为 null，完整时 reason 为空字符串。部分数据无效为 PARTIAL，旧版未采集为 LEGACY，目标变化为 SOURCE_CHANGED，其他原因沿用 ResourceManager 错误码。未开始时 load 通常为空。loadComparison 为 MATCHED、VARIED、UNKNOWN 或 PENDING，分别表示五项起点指标相同、有差异、存在缺失或尚无全部快照。
- serialMedian 与 parallelMedian 各含 elapsedMs 和 criticalMs。偶数取中间两项的均值。speedup 和 reduction 按两列 elapsedMs 中位数计算，未完整成功时这四个结果均为 null。原始轮次和应用时间仍可查看。

## v0.3.0-alpha.1 性能实验

路径相对于 `/api/v1/work/experiments`。同源写请求携带 `X-YarnPilot: 1`。页面在实验活动期间约每 2 秒读取历史，其他时间约每 9 秒刷新。后文的独立实验资源、事件流和服务端文件下载属于后续设计。

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | 根路径 | 当前连接所有方案及其结果，按创建时间倒序 |
| GET | `/{id}` | 读取一份方案和最新运行状态 |
| POST | `/plans` | 复核并保存方案，返回 200。请求头 `Idempotency-Key` 为新建的 32 位小写十六进制编号，`X-YarnPilot-Client` 原样使用 `GET /api/v1/work/client` 的 checked |
| POST | `/{id}/start` | 无请求体。确认启动返回 202。按方案编号幂等，已启动或已结束时返回原实验 |
| POST | `/{id}/stop` | 无请求体。持久化停止并返回 200，重复停止返回最新状态。仍有在途作业时需继续读取，直至确认终态 |

保存请求示例如下。input 使用实际数据管理接口返回的输入版本 ID。

```json
{
  "name": "订单日报对照",
  "queue": "default",
  "tasks": [
    { "template": "sales", "input": "<orders-id>" },
    { "template": "daily", "input": "<orders-id>" }
  ],
  "limit": 2
}
```

alpha.15 创建方案省略 `critical` 和 `deadlineSeconds`。兼容旧客户端传入的 `critical` 必须属于本批模板，未指定模板却传入单项时限会返回 `BAD_PLAN`。无单项目标时 `criticalMs` 和 `onTime` 返回 null，报告中单项目标的时间值为空，原因为 `NOT_APPLICABLE`。各项 `perJob.critical` 均为 false。CSV 和 JSON 保留兼容列，HTML 和页面不再显示单项目标。

名称 1 至 40 个字符，模板 2 至 4 个且不重复，并发上限 2 至模板数。相同键、请求和客户端返回同一实验，内容改变返回 `KEY_REUSED`。业务冲突为 HTTP 409，另有 `BAD_PLAN`、`PLAN_MISSING`、`SOURCE_CHANGED`、`EXPERIMENT_ACTIVE`、`NOT_STARTED` 和原有作业错误。实验运行时换连接地址、清除连接或重新保存客户端也会返回 `EXPERIMENT_ACTIVE`。

返回对象包含 id、spec、created、started、ended、state、issue、mode、actor、cluster、root、checked、rounds、speedup、reduction。外层时间为 ISO 8601。rounds 按串行、并发排列，每轮有 limit、start、end、elapsedMs、criticalMs、tasks。每项有 template、file、version、sha、rows、runId、state、issue、submitted、ended、apps。轮次和任务时间点为 Unix 毫秒，耗时单位为毫秒。apps 沿用作业的原生应用字段。未投递任务为 PENDING，缺失的时间和不可计算的对比值返回 null。

加速比 speedup 为串行耗时除以并发耗时。reduction 为 1 减去并发耗时与串行耗时之比，负值表示更慢。关键作业交付时间从该轮起点算至关键作业成功结束。输出不符或未成功结束的实验不会给出加速比。

## v0.2.0 作业接口

下表路径相对于 `/api/v1/work`。同源 JSON 写请求携带 `X-YarnPilot: 1`。文件下载返回二进制。v0.2.0 只提供当前连接的工作区和列表，不使用后文规划的游标或事件流。

上传、生成和删除输入还需携带 `X-YarnPilot-Client`，值原样使用打开工作区时 `GET /client` 返回的 `checked` 字符串。客户端重新启用后旧值失效。缺少或不匹配时，若当前连接可用，服务返回 HTTP 409 和 `SOURCE_CHANGED`，不修改 HDFS。刷新页面并核对实际目录后再执行。该值用于识别页面所见的客户端配置，不承担身份验证。

| 方法 | 路径 | 输入和返回 |
|---|---|---|
| GET | `/client` | 当前连接绑定的执行端、上次检查结果或 null |
| POST | `/client/check` | mode 为 ssh 或 local，root 为 HDFS 工作目录，manager 为客户端能访问的 RM 根地址。ssh 另需 host、port、user、key 别名。仅检测，不保存 |
| PUT | `/client` | 同一请求体，重新检测，必要能力通过后保存。Hive 可选 |
| GET | `/data/browse?path=inputs` | path 可为空或 inputs、runs 及其子目录。返回文件名、目录标识、字节数、权限和修改时间 |
| GET | `/data` | 与 HDFS 目录核对后的可用输入版本，含摘要、行数和期望结果 |
| POST | `/data` | name、kind 和原始 UTF-8 字节的 Base64 content。kind 取 words、search、logs、orders。上限 2 MiB |
| POST | `/data/generate` | kind 取 search、logs 或 orders，rows 为 1 至 40000，seed 为绝对值不超过 2147483647 的整数 |
| GET | `/data/{id}`、`/data/{id}/file` | 校验后返回前 100 行且最多 16 KiB 的预览及副本信息，或下载原文件 |
| DELETE | `/data/{id}?confirm={id}` | 确认匹配且没有运行引用才删除，保留版本记录 |
| POST | `/reviews` | name、template、input 版本 ID 和 queue。template 为 wordcount、keywords、access、sales、daily。返回一次核对快照、唯一 ID 和十分钟有效期 |
| POST | `/runs/{id}` | 确认核对 ID，无需正文。已确认的同一 ID 重复调用返回已有记录，未提交的核对在服务重启后失效 |
| GET | `/runs` | 按提交时间倒序返回当前连接的运行、快照、应用列表、最近 12 KiB 日志和最终结果 |
| POST | `/runs/{id}/stop` | 无需正文。请求停止该运行关联的活动应用。已终止或正在停止的运行保持原状态 |

业务冲突返回 HTTP 409 与 code。典型情况有 HOST_IDENTITY、SOURCE_CHANGED、INPUT_CHANGED、IN_USE、REVIEW_EXPIRED。采集失败由监控接口的错误处理返回。服务端不接收自定义命令、私钥正文或自由 SQL。

## v0.4.0-rc.1 数据来源

页面地址不再需要 `source` 参数，旧书签保留其余查询参数和路由。概览只接受当前连接的 `source=live` 响应。历史报告继续使用 `source=history`。未配置连接时不请求集群或作业接口。上传文件须明确选择非空文件。实验输入生成器默认折叠，只有主动提交后才调用 `POST /api/v1/work/data/generate`。数据与作业接口的请求和响应格式不变。

本文定义计划中的平台接口，供前后端实现与验收对照。统一前缀为 /api/v1。路径中的花括号表示资源标识。对外使用 JSON，时间按 ISO 8601 UTC 传递，时长字段以 Ms 结尾。列表使用 cursor、limit 和 nextCursor，默认每页 20 项。

## v0.1-alpha.3 已实现的单连接设置

本机同源 JSON 接口。下列路径沿用 /api/v1 前缀。修改及测试请求携带 `X-YarnPilot: 1`，有请求体时使用 `application/json`。设置接口与下一节的实时快照已实现，主要资源及实验接口为后续设计。

| 路径 | 操作 | 返回 |
|---|---|---|
| GET /settings | 读取服务状态 | preferences、connection 和 check。未配置时后两者为 null |
| PUT /settings/preferences | language 为 zh 或 en，theme 为 light 或 dark | 已保存的偏好 |
| POST /settings/connection/checks | name、url。只读测试草稿，不保存 | 检查结果 |
| PUT /settings/connection | name、url。保存配置并重新检查 | connection 和 check。地址有效但不可达时仍可保存 |
| DELETE /settings/connection | 清除本机已保存的连接 | 204 |

name 去除首尾空白后为 1–64 个字符。url 是 HTTP(S) 服务根地址，不含用户信息、子路径、查询或片段。connection 含 id、name、url。首次保存、更换规范化地址或清除后重新保存会生成新 id。改名且地址不变时沿用原 id。按 [ResourceManager REST API](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/ResourceManagerRest.html) 仅读取 `/ws/v1/cluster/info`，不跟随重定向，不发凭据。check 含 status、checkedAt、httpStatus 及可读时的 clusterId。READABLE 仅表示集群信息可读，DENIED 表示 401/403，EMPTY 表示无内容，INVALID_RESPONSE 表示内容无法识别，HTTP_ERROR 表示其他 HTTP 异常，TIMEOUT 与 UNREACHABLE 表示超时与不可达。远端不可读是检查结果，与平台 API 自身失败分开显示。

## v0.1.0 已实现的实时快照

`GET /api/v1/clusters/{id}/overview` 中 id 为已保存连接的 UUID。此阶段一次返回当前快照及列表，不接收目标地址、历史范围或分页参数。单次 4.5 秒内依次读取 info、metrics、nodes、scheduler、apps?limit=100、info，info 限 64 KiB，其他响应各限 4 MiB。首尾集群 ID 不同、档案不存在、请求使用旧连接编号或采集中档案被替换时返回 409 SOURCE_CHANGED。已换目标的采集结果和错误都丢弃。旧标签页清空样本并提示重新加载。远端检查失败返回 503，code 沿用上面的错误分类。空应用集合有效，HTTP 204 表示接口无响应内容。若汇总字段全部无效或 queues.queue 的类型错误，返回 503 INVALID_RESPONSE，避免把错误响应当成空闲。

| 字段 | 口径 |
|---|---|
| source、profile、clusterId、sampledAt | live、已保存的连接、ResourceManager 报告的集群 ID 字符串、后端完成读取时的 UTC 时间 |
| summary | activeNodes、totalNodes、running 取自集群汇总。cores / cpu 表示已分配 / 总 vCore，used / memory 为已分配 / 总内存 GiB。运行数取 appsRunning，可能晚于应用结束释放 |
| summary.queues | CapacityScheduler 叶队列 name、used、limit、running、waiting。内存单位 GiB，limit 取默认分区 effectiveMinResource 的保障量，允许超出。计数来自 numActiveApplications 与 numPendingApplications，和应用状态筛选口径可能不同。无法识别叶队列时显示无数据 |
| nodes | name、state、report、memoryMiB、totalMiB、cores、totalCores。节点总量为已分配与可分配之和，报告为空不推断健康 |
| applications | 在返回的至多 100 项中按 startedTime（Unix 毫秒）倒序，含 id、name、type、queue、state、finalStatus、elapsedMs、memoryMiB、cores、progress（百分比）。名称为空时以应用 ID 显示。FINISHED 有明确结果时以最终状态显示。申请量本阶段未采集 |

未上报、不适用或负的资源值为 null，分母为零时不计算百分比。前端每 5 秒更新一次，禁止重叠请求。连续三次失败后标记过期并保留最后有效时间。连接或集群身份变化时清空前一来源。此阶段详细列表与趋势均从快照生成，下面的历史查询及独立资源接口为后续设计。

## 主要资源

> 以下资源表和交互示例保留了早期设计，包含尚未开放的接口。联调请从[文档开头](#06-api-接口文档)查找对应版本。

| 方法与路径 | 输入 | 结果 |
|---|---|---|
| POST /clusters | name, endpoints, clientProfile, credentialRef | 连接编号和未检测状态 |
| POST /clusters/{id}/checks | mode 为 read 或 smoke | 自检任务，逐项返回状态、缺失能力和修复提示 |
| GET /clusters/{id}/overview | from, to, stepSeconds | 指标、来源、单位、最后采样时间、过期标志 |
| GET /clusters/{id}/nodes | state, cursor | 节点、健康状态和分配量 |
| GET /clusters/{id}/queues | queue | 队列层级、容量、等待和运行数 |
| GET /clusters/{id}/applications | queue, state, cursor | 只读 YARN 应用列表，含 id、名称、类型、队列、状态、耗时与资源 |
| GET /clusters/{id}/applications/{applicationId} | 无 | 单个应用的分配量、申请量、进度和可用诊断 |
| GET /datasets | clusterId, path | 允许范围内的目录、大小、副本和可访问性 |
| POST /datasets/generations | clusterId, template, seed, rows, target | 生成任务和输入版本 |
| POST /datasets/uploads | 文件、目标目录、校验摘要 | 上传任务，校验完成后可绑定 |
| GET /datasets/{id}/preview | maxLines | 截断内容、是否截断及编码 |
| POST /jobs | templateId, datasetId, queue, parameters | 作业编号和版本 |
| GET /jobs | clusterId, kind | 模板和已保存作业列表 |
| POST /jobs/{id}/runs | version, overrides | 新逻辑运行编号 |
| GET /runs/{id} | 运行编号 | 状态、应用列表、时间来源、输出地址和校验结果 |
| GET /runs/{id}/logs | appId, cursor, limit | 有权限的日志片段、证据编号与下一页 |
| POST /runs/{id}/stop | reason | 停止请求，最终结果由详情确认 |
| POST /plans | 作业版本列表、输入版本、顺序、队列和约束 | 不可变方案版本 |
| POST /experiments | planVersionId, mode, limits, repeats, budget | 实验编号、预计轮次和初始状态 |
| GET /experiments | clusterId, state, from, to | 历史实验和筛选结果 |
| GET /experiments/{id} | 实验编号 | 快照、轮次、各作业状态、事件游标 |
| POST /experiments/{id}/stop | reason | 停止新任务并追踪在途任务 |
| POST /experiments/{id}/replay | 可选的参数覆盖及差异确认 | 新实验编号、来源编号、条件差异 |
| GET /experiments/{id}/report | 可选格式 json、csv、html | 指标、约束、图表数据、缺口和建议 |
| POST /experiments/{id}/adopt | recommendationId, expectedPlanVersion | 新方案版本，原方案仍可查 |
| GET /work/hbase/applications | scope, jobType, from, to | 已实现的类型时间查询见本文首节 |
| POST /diagnoses/preview | runId 或 experimentId, evidenceIds | 本地规则、脱敏预览、摘要指纹、有效期 |
| POST /diagnoses | previewId, digest, consent, modelProfile | 对指定快照的分析任务 |
| GET /operations/{id} | 异步操作编号 | 进度、结果引用或失败信息 |

## 一次对比实验的交互示例

下表中的 ID 和数值仅用于约定字段含义。客户端先取得方案 pv-7，向 POST /experiments 提交请求。服务端返回 202、实验编号 ex-21、状态 QUEUED 和查询地址。客户端随后读取详情并订阅事件。

| 请求字段 | 示例 | 校验 |
|---|---|---|
| planVersionId | pv-7 | 版本存在，输入、队列与集群均可用 |
| mode | compare | compare 为指定策略对比，optimize 为自动搜索 |
| limits | [1, 4] | 去重正整数，不超过就绪作业数和部署上限 |
| repeats | 1 | 正整数，优化默认每档 3 次 |
| budget.maxRounds | 2 | 覆盖计划轮次，优化还需预留复测 |
| budget.maxDurationMs | 900000 | 到期后停止继续投递，跟踪已提交任务 |
| criticalJobId | daily-report | 属于当前方案 |
| deadlineMs | 90000 | 从批次起点算起的关键作业交付上限 |

报告应至少包含 conditions、rounds、perJob、missingMetrics、validation 和 evidenceRefs。每个时间指标返回 value、unit、source 和 estimated。缺失时 value 为空并给出 reason。优化结果额外包含被排除的候选、复测状态、推荐标识和可采用标志。

## 事件与重试

GET /experiments/{id}/events 使用 SSE。事件含递增 id、类型、发生时间、对象编号和变更字段。类型包括 round.started、run.changed、application.linked、sample.received、report.ready 和 experiment.finished。

重连携带 Last-Event-ID。事件超出保留窗口时先重新拉取详情快照，再从返回的游标继续。重复序号在客户端丢弃。界面关闭后任务继续运行。

创建运行、实验、复跑和采用建议均带 Idempotency-Key。同一键与同一请求返回原结果，键相同而内容不同则返回 409。异步操作返回 202 表示已受理。停止请求需要等到运行状态确认后才能显示已取消。

## 错误与访问控制

| HTTP | 业务错误示例 | 用户动作 |
|---|---|---|
| 400 / 422 | 参数越界、输入版本不匹配、预算不足 | 指向具体字段和修复办法 |
| 401 / 403 | 未认证、目录或应用无权限 | 检查服务身份及授权范围 |
| 404 | 资源不存在、历史日志过期 | 保留原记录并注明来源不可访问 |
| 409 | 重复键冲突、旧版本建议、状态冲突 | 刷新后重新核对 |
| 503 | 依赖不可用或采集服务异常 | 显示最后有效结果与重试入口 |

错误响应包含 code、message、field、requestId 和 retryable。敏感凭据及原始异常堆栈只在受控环境处理。模型分析预览变化或过期须重新预览。所有修改接口校验操作者权限、所属集群和资源范围。
