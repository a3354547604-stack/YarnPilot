# 06 API接口文档

**v0.5.1** · [连接](#连接和概览) · [客户端](#作业客户端) · [文件](#工作区文件) · [运行](#作业运行) · [实验](#性能实验) · [优化](#自动并发优化) · [同步](#hbase-同步)

仅列出[服务端](../../server/src/main/java/dev/yarnpilot)实际映射的路由。早期资源、事件流和模型调用见[历史草案](../archive/06-API接口文档.md)。工作台通过轮询查询进度。

## 调用约定

- 本机同源，Host 为 localhost、127.0.0.1 或 IPv6 回环地址。发送 Origin 时须与请求同源。除 GET、HEAD 外均带 `X-YarnPilot: 1`。有正文时默认使用 `application/json`，上传原始字节例外。
- 当前连接与作业客户端分别读取。需要客户端版本的操作传 `X-YarnPilot-Client`，值为 `GET /api/v1/work/client` 返回的 `checked` 原文。条件头防止误用旧配置，不能替代身份认证。
- `Idempotency-Key` 使用 32 位小写十六进制新键。同一次保存重试沿用原键，更改内容需换键。确认启动已有运行或批次使用原编号。核对、保存、预览都不等于提交。
- 路径参数和查询值分别 URL 编码。外层日期时间通常为 ISO 8601 字符串，应用时间与轮次时间点按字段使用 Unix 毫秒。空值表示缺测或不适用，零保留原意。
- [本机访问限制](../../server/src/main/java/dev/yarnpilot/LocalApiFilter.java)拒绝时为 403 LOCAL_ONLY。业务异常通常为 409，设置校验可为 422，采集失败可为 503。平台错误对象含 `code、message、field、requestId、retryable`。遇到 SOURCE_CHANGED 先刷新绑定，遇到 RUN_ACTIVE 或 EXPERIMENT_ACTIVE 先核实在途任务。

## 连接和概览

以下路径相对 `/api/v1`。

| 方法与路径 | 操作 | 返回 |
|---|---|---|
| GET /settings | 读取服务状态 | preferences、connection 和 check。未配置时后两者为 null |
| PUT /settings/preferences | language 为 zh 或 en，theme 为 light 或 dark | 已保存的偏好 |
| POST /settings/connection/checks | name、url。只读测试草稿，不保存 | 检查结果 |
| PUT /settings/connection | name、url。保存配置并重新检查 | connection 和 check。地址有效但不可达时仍可保存 |
| DELETE /settings/connection | 清除本机已保存的连接 | 204 |
| GET /clusters/{id}/overview | 已保存连接的 UUID | 本次真实采样，连接或集群身份变化时拒绝过时结果 |

name 去除首尾空白后为 1–64 个字符。url 是 HTTP(S) 服务根地址，不含用户信息、子路径、查询或片段。connection 含 id、name、url。首次保存、更换规范化地址或清除后重新保存会生成新 id。改名且地址不变时沿用原 id。按 [ResourceManager REST API](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/ResourceManagerRest.html) 仅读取 `/ws/v1/cluster/info`，不跟随重定向，不发凭据。check 含 status、checkedAt、httpStatus 及可读时的 clusterId。READABLE 仅表示集群信息可读，DENIED 表示 401/403，EMPTY 表示无内容，INVALID_RESPONSE 表示内容无法识别，HTTP_ERROR 表示其他 HTTP 异常，TIMEOUT 与 UNREACHABLE 表示超时与不可达。远端不可读是检查结果，与平台 API 自身失败分开显示。

`GET /api/v1/clusters/{id}/overview` 中 id 为已保存连接的 UUID。一次返回当前快照及列表，不接收目标地址、历史范围或分页参数。单次在 4.5 秒预算内依次读取 info、metrics、nodes、scheduler、apps?limit=100、info，info 限 64 KiB，其他响应各限 4 MiB。首尾集群 ID 不同、档案不存在、请求使用旧连接编号或采集中档案被替换时返回 409 SOURCE_CHANGED。已换目标的采集结果和错误都丢弃。旧标签页清空样本并提示重新加载。远端检查失败返回 503，code 沿用上面的错误分类。空应用集合有效，HTTP 204 表示接口无响应内容。若汇总字段全部无效或 queues.queue 的类型错误，返回 503 INVALID_RESPONSE，避免把错误响应当成空闲。

| 字段 | 口径 |
|---|---|
| source、profile、clusterId、sampledAt | live、已保存的连接、ResourceManager 报告的集群 ID 字符串、后端完成读取时的 UTC 时间 |
| summary | activeNodes、totalNodes、running 取自集群汇总。cores / cpu 表示已分配 / 总 vCore，used / memory 为已分配 / 总内存 GiB。运行数取 appsRunning，可能晚于应用结束释放 |
| summary.queues | CapacityScheduler 叶队列 name、used、limit、running、waiting。内存单位 GiB，limit 取默认分区 effectiveMinResource 的保障量，允许超出。计数来自 numActiveApplications 与 numPendingApplications，和应用状态筛选口径可能不同。无法识别叶队列时显示无数据 |
| nodes | name、state、report、memoryMiB、totalMiB、cores、totalCores。节点总量为已分配与可分配之和，报告为空不推断健康 |
| applications | 在返回的至多 100 项中按 startedTime（Unix 毫秒）倒序，含 id、name、type、queue、state、finalStatus、elapsedMs、memoryMiB、cores、progress（百分比）。名称为空时以应用 ID 显示。FINISHED 有明确结果时以最终状态显示。此列表未采集申请量 |

`GET /api/v1/clusters/{id}/overview` 中的 `applications[].name` 保留原值。可空字段 `applications[].run`，仅包含本机运行 `id` 和作业 `name` 两个字符串。旧响应缺省时按未关联处理。

仅在 `yp-<运行 ID>` 能定位本机运行、连接 ID 与集群 ID 一致、YARN 应用名称与标签及用户通过原有跟踪校验、该应用 ID 已记入运行快照时返回关联。其他情况返回 `null`。监控先于跟踪器看到应用时暂时显示原名，后续采样可补齐。多个应用可以关联同一运行。无额外集群请求，无日志、路径或执行凭据进入该字段。

## 作业客户端

以下路径相对 `/api/v1/work`。

| 方法与路径 | 参数与行为 |
|---|---|
| GET /client | 活动连接的绑定或 null |
| POST /client/check | JSON 含 mode（local 或 ssh）、root、manager。ssh 另传 host、port、user、key 别名。检查不保存 |
| PUT /client | 与检查相同的正文。重查通过后保存，Hive 可选 |
| DELETE /client | 当前客户端版本必填，成功返回 `{"enabled":false}`。保留监控和已有本机历史 |

保存时浏览器发送以下条件头。

| 请求头 | 来源和约束 |
| --- | --- |
| `X-YarnPilot-Profile` | 当前已保存连接的 `id`。传入此值但不带客户端版本，表示页面预期当前没有绑定 |
| `X-YarnPilot-Client` | 已有客户端时携带当前已保存的 `checked` 原文，不能改用预检查结果的时间 |
| `X-YarnPilot-Cluster` | 已知目标集群编号时携带。优先使用刚确认的检查结果，重新探测必须得到同一编号 |

服务在探测前和写入锁内两次核对连接和绑定版本。条件不满足时返回 HTTP 409 和 `SOURCE_CHANGED`，不替换绑定。以上请求头用于并发核对，不能用于鉴权。旧调用者不传新增条件时沿用原有的就绪、连接和在途作业检查。

未绑定客户端时允许按当前连接读取运行、实验、分析及优化历史。HDFS 文件和 HBase 指标仍依赖有效客户端。已有的停用接口及进行中任务保护保持不变。

## 工作区文件

以下路径相对 `/api/v1/work`。文件写操作携带客户端版本。`id` 为当前选择标识，`meta.fileId` 标识同一文件，`meta.path` 表示真实相对路径。变更后用最新响应更新选择。文件摘要列表中的 `expected` 可为空。

| 方法与路径 | 参数与行为 |
|---|---|
| GET /files | 推荐 `?path=inputs&limit=200&cursor=`。返回 `{items,next}`，不传 cursor 则走兼容 offset 数组接口 |
| GET /files/{id} | 按选择标识读取文件记录 |
| GET /files/{id}/preview | 子目录传 dir。返回文本、截断标记、路径、大小、副本、busy 和可选关联运行 |
| GET /files/{id}/download | 子目录传 dir，返回字节流 |
| GET /files/conflict | name 必填，返回空对象或 file、busy、managed |
| GET /files/{id}/usage | 返回 busy，实际写入时再次核对 |
| POST /files/upload | 查询参数 name、kind，可选 replace。正文 `application/octet-stream`，必须传幂等键。最大 64 MiB |
| POST /files/generate-as | 正文 kind、rows、seed。查询参数 name、replace 可选，建议带幂等键 |
| POST /files/{id}/rename | 正文 `{"name":"sales.csv"}`，返回新选择标识 |
| POST /files/{id}/register | 正文如 `{"kind":"words","template":"wordcount"}`。核验后保存只读引用，template 可省略 |
| DELETE /files/{id} | confirm 查询参数须与 id 相同，删除实际文件，保留历史 |
| GET /files/migration-preview | 返回 COPY、CONFLICT、MISSING、CHANGED 或 CHECK，只读 |
| GET /data | 返回已关联输入，供作业选择 |

`GET /api/v1/work/files?path=inputs&limit=200&cursor=` 返回 `{items,next}`，首次留空，续页 URL 编码传回 next，null 表示结束。limit 为 1–500 的上限，过滤后可为空，以 next 为准。目录 inode、修改时间、子项数或工作区不符时返回 DIRECTORY_CHANGED，刷新第一页。游标不提供快照或写权限，文件选择 ID 是不透明字符串。省略 cursor 仍是原 offset 数组接口。

- `path` 为 inputs、outputs、runs 或受限子目录。上传名称以字母、数字、短横线或下划线开头，最长 100 个字符且 UTF-8 不超过 255 字节。重名时先检查冲突，明确覆盖才传 `replace`，值为旧选择标识。
- 上传的 kind 为 words、search、logs 或 orders。生成只支持后三种，rows 为 1 至 40,000，整数 seed 的绝对值不超过 2147483647。模板核验限制见[作业模板](../product/03-功能规格说明书.md#作业模板)。
- FILE_CHANGED 要刷新，FILE_IN_USE 等待任务终态，INPUT_CHANGED 需重新核对，OPERATION_RECOVERY_REQUIRED 先对账。HDFS_QUOTA、HDFS_CAPACITY 和 LOCAL_STAGING_FAILED 分别排查配额、可写数据节点及服务端暂存目录。

### 兼容入口

以下路径也相对 `/api/v1/work`，新集成优先使用上述文件接口。

| 方法与路径 | 行为 |
|---|---|
| GET /data/browse | path 为空或受限相对目录，列出目录项 |
| GET /data/{id} | 预览 |
| GET /data/{id}/file | 下载 |
| POST /data | JSON 传 name、kind 和 Base64 content，解码后限 2 MiB |
| POST /data/generate | JSON 传 kind、rows、seed，按默认名称生成 |
| POST /files/generate | 与上一行相同 |
| DELETE /data/{id} | 要求 confirm 与 id 相同，仍需满足当前可写及使用状态检查 |

### GET /api/v1/work/storage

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

## 作业运行

以下路径相对 `/api/v1/work`。

| 方法与路径 | 参数与行为 |
|---|---|
| POST /reviews | JSON 传 name、template、input、queue。input 为当前选择 ID。返回核对记录，十分钟有效，未确认的核对在重启后失效 |
| POST /runs/{id} | 使用核对 ID 确认入队，无正文。相同 ID 已受理时返回已有记录 |
| GET /runs | 返回当前连接的运行列表，按 `plan.id` 定位单条。可传 `includeOrigin=true` |
| POST /runs/{id}/stop | 请求停止，继续查询到终态 |
| GET /runs/{id}/timing | 阶段耗时和输入副本开销 |
| GET /runs/{id}/input-status | SAME、CHANGED、RENAMED、MISSING 或 UNAVAILABLE。currentId 可空 |

例如核对一次词频统计，替换 input 和队列后向 `POST /api/v1/work/reviews` 发送以下正文。用户确认前不调用提交接口。

```json
{"name":"词频核对","template":"wordcount","input":"<文件选择标识>","queue":"default"}
```

`GET /api/v1/work/runs?includeOrigin=true` 保留当前连接的列表顺序和原字段，每条记录额外带有 `origin`。单次作业为 null，批量作业的对象如下。

| 字段 | 含义 |
| --- | --- |
| kind | EXPERIMENT 或 OPTIMIZATION |
| experiment、name | 实验 ID、实验名称 |
| optimization | 优化 ID，实验对照轮为 null |
| round | 从 1 开始的运行轮序号。实验奇数轮串行，偶数轮并发。优化包含复测轮 |
| limit | 该轮允许同时运行的最大作业数 |

省略参数或指定 false 时返回原结构。该查询只使用本机保存的调度编号和客户端快照，不访问集群。页面按来源决定停止入口，已有停止接口及调度规则不变。核对过期后重新请求 `POST /reviews`，用户再次确认后才调用 `POST /runs/{id}`。

`GET /api/v1/work/runs/{id}/timing` 返回 `{run,input,scope,cleanupState}`，未找到或非当前连接返回 RUN_MISSING。run 包含 elapsedMs、yarnMs、outsideMs、launchWaitMs 和可选 trace。trace.stages 的键为 dispatch、pre、engine、submit、read、post、verify、Map、Reduce，单位毫秒。trace.events 含 at、state、issue。input 为[副本计时](05-数据库设计.md)或 null，scope 为 run、experiment、optimization 或 null，清理异步完成后可重新查询。

`GET /api/v1/work/experiments/{id}/report` 的 `perJob[].observations[].breakdown` 与上述 run 同结构，未提交时为 null。详见[指标说明](../decisions/005-作业耗时口径.md)。

浏览器从既有 `GET /api/v1/work/runs` 的选中记录读取 `state`、`issue`、`apps`、`log`、`submitted` 和 `ended`，按[诊断规则](../product/03-功能规格说明书.md#本地诊断)显示提示。切换记录后按新快照计算。展开证据不发请求，不新增诊断路由、模型调用或写操作。客户端日志详情仍是本机原文。

## 性能实验

以下路径相对 `/api/v1/work/experiments`。根路径表示直接调用此前缀。

| 方法 | 路径 | 行为 |
|---|---|---|
| GET | 根路径 | 当前连接所有方案及其结果，按创建时间倒序 |
| GET | `/{id}` | 读取一份方案和最新运行状态 |
| POST | `/plans` | 复核并保存方案，返回 200。请求头 `Idempotency-Key` 为新建的 32 位小写十六进制编号，`X-YarnPilot-Client` 原样使用 `GET /api/v1/work/client` 的 checked |
| POST | `/{id}/start` | 无请求体。确认启动返回 202。按方案编号幂等，已启动或已结束时返回原实验 |
| POST | `/{id}/stop` | 无请求体。持久化停止并返回 200，重复停止返回最新状态。仍有在途作业时需继续读取，直至确认终态 |
| GET | `/{id}/capacity` | 只读检查队列和输入 |
| GET | `/{id}/samples` | round 为零基轮次 |
| GET | `/{id}/report` | 从已结束实验的本机证据重建报告 |

保存请求示例如下。input 使用实际数据管理接口返回的文件选择标识。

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

可选 repeats 为 1 至 5 组，默认 1。budget 为最多提交的作业次数，最少 1，最大及默认值为模板数 × 2 × repeats。达到预算且未完成计划时等待在途终态，然后返回 BUDGET_EXHAUSTED。每组先串行，再按 limit 并发。

当前工作台创建方案省略 `critical` 和 `deadlineSeconds`。兼容旧客户端传入的 `critical` 必须属于本批模板，未指定模板却传入单项时限会返回 `BAD_PLAN`。无单项目标时 `criticalMs` 和 `onTime` 返回 null，报告中单项目标的时间值为空，原因为 `NOT_APPLICABLE`。各项 `perJob.critical` 均为 false。CSV 和 JSON 保留兼容列，HTML 和页面不再显示单项目标。

名称 1 至 40 个字符，模板 2 至 4 个且不重复，并发上限 2 至模板数。相同键、请求和客户端返回同一实验，内容改变返回 `KEY_REUSED`。业务冲突为 HTTP 409，另有 `BAD_PLAN`、`PLAN_MISSING`、`SOURCE_CHANGED`、`EXPERIMENT_ACTIVE`、`NOT_STARTED` 和原有作业错误。实验运行时换连接地址、清除连接或重新保存客户端也会返回 `EXPERIMENT_ACTIVE`。

返回对象包含 id、spec、created、started、ended、state、issue、mode、actor、cluster、root、checked、rounds、speedup、reduction。外层时间为 ISO 8601。rounds 按串行、并发排列，每轮有 limit、start、end、elapsedMs、criticalMs、tasks。每项有 template、file、version、sha、rows、runId、state、issue、submitted、ended、apps。轮次和任务时间点为 Unix 毫秒，耗时单位为毫秒。apps 沿用作业的原生应用字段。未投递任务为 PENDING，缺失的时间和不可计算的对比值返回 null。

### 容量与环境检查

- `GET /api/v1/work/experiments/{id}/capacity` 验证当前配置与计划绑定一致后读取队列。queueMB、requestMB、slots 均可空。按队列上限除以单个 AM 取整申请值向下取整，未扣当前已用额度。混合 Hive 或缺少参数不猜测。inputs[] 包含 template、rows、skipped、units（词数或有效记录数）、cents（订单金额，分）。此请求不启动作业。
- 详情 rounds[].peakLaunchedJobs 为按应用区间计算的作业峰值，缺测为 null。基准 base.amLimitMB 从已记录的容量信息派生。samples 中 amBlocked 只记录当次明确的 AM 限制。详见[数据库](05-数据库设计.md)。
- report.checks 的 inputs 是与冻结输入一致并成功运行的核对数，outputs 是其中也与预期输出匹配的数量。amBlockedRounds 是有明确 AM 受限样本的零基轮次，显示时从 1 起算。原 validation 仍兼容，输出数不能单独决定比较或推荐。HTML、JSON、CSV 增加相应事实项，不导出原始调度诊断。

以下字段随实验、报告或优化详情返回。`environment.requested` 为本次请求时刻，历史可空。`environment.rounds[]` 按零基索引记录检查状态。等待中批次尚未结束，当前检查的 `admitted` 为空，不应当成已提交作业。

| 字段 | 语义 |
|---|---|
| index、policy、streak、window | 轮序、samples / intervalMs / timeoutMs、连续有效数及对应读数 |
| since、last、admitted、releaseMs | 开始检查、最新起点检查、放行时刻和等到空闲的毫秒数。前三项为 ISO 时间，放行前用 last−since 展示已等待。 |
| first、current、observation | 首读、起点检查最新值、运行中保留的异常或最后读数。含 load、base、submitted（集群累计提交数）、containers、队列及可用资源。缺测值为 null。 |
| reason、checked、checks、interference、sealed | 等待原因、运行检查时刻及次数、首次干扰原因、收尾时刻 |

实验详情新增 `comparable`，轮次 `launchOverlap` 为空表示不适用或无法确认。报告 `validation.complete` 表示计划执行证据完整，`grade` 取 COMPARABLE、OBSERVATION、INCOMPLETE、INVALID。须使用 `validation.comparable` 控制比较，不能只看 SUCCEEDED 或 MATCHED。不可比时保留逐轮观测，汇总加速比为空。优化缺少证据时不返回可采用的胜者。

ENV_TIMEOUT 为放行超时，区别于 ROUND_TIMEOUT 和 TOTAL_TIMEOUT。ENV_MISMATCH 表示基准不同，ENV_GAP 表示过程检查缺口，ENV_ACTIVITY 表示提交计数不符，ENV_UNKNOWN 表示无法确认，ENV_LEGACY 表示历史未采集，LOAD_CHANGED 表示已有起点值不同。判据见[决策 006](../decisions/006-实验环境与结论可信度.md)。

### 资源样本

`GET /api/v1/work/experiments/{id}/samples?round=0` 返回当前连接下单轮的本地样本。round 为从 0 开始的必填整数，对应实验详情中的 rounds 下标。不存在或不属于当前连接的方案返回 409 PLAN_MISSING，越界返回 409 BAD_ROUND。

| 字段 | 说明 |
|---|---|
| experiment、round | 实验编号与轮次索引 |
| source | 本轮有在途作业时为 live，否则为 history。两者均来自真实采集 |
| now、periodMs | 服务器当前 Unix 毫秒和目标采样间隔 2000 毫秒 |
| points、truncated | 按写入顺序返回最近 1800 项以内的[采样明细](05-数据库设计.md)。有更早数据未返回时 truncated 为 true |
| reason | 有样本时为空字符串。未开始为 NOT_STARTED，等待首个读数为 WAITING，历史无样本为 NO_SAMPLES |

整次失败可见 SOURCE_CHANGED、CLOCK_CHANGE 和 ResourceManager 错误码。单项缺失可见 PARTIAL、QUEUE_MISSING、QUEUE_AMBIGUOUS、NO_MATCH、TERMINAL 或具体读取错误。无匹配应用与使用量为零分开处理。历史页面请求所选组的两轮，实验未结束时约每 2 秒刷新。接口不发起提交、停止或补采。

### 分析与导出

`GET /api/v1/work/experiments/{id}/report` 只读当前连接下已结束的实验，返回 JSON。找不到或归属不符返回 HTTP 409 和 `PLAN_MISSING`，未开始或进行中返回 HTTP 409 和 `REPORT_NOT_READY`。报告仅使用本机持久化证据，不重新请求集群或调用模型。此版仅提供本机分析。

| 字段 | 口径 |
|---|---|
| experiment、state、source、formula | 实验编号、终态、history、v1 |
| conditions | 集群编号、队列、历史关键模板、并发上限、组数、预算、历史关键时限（秒，可空）、全实验起点负载比较 |
| validation | comparable 决定是否展示比较。verified 与 planned 按逻辑作业计数。reasons 列出失效原因，如 INPUT_CHANGED、APP_MISMATCH、OUTPUT_MISMATCH |
| summary | total 和 critical 分别为整批及关键交付的 A、B 比较。speedup 为整批 A/B，reduction 为 1−B/A 的小数值 |
| rounds | 从 0 起，按 1A、1B、2A、2B 顺序给出 index、limit、total、critical、onTime、load、resources。单项目标相关值仅用于旧方案 |
| perJob | 固定模板和输入版本、摘要、行数、关键标志，三种时间比较和各轮 observations。每项观测含 ref、times、state、issue、outputRows |
| evidenceRefs | 通过 ref（如 R2-J4，轮和位置从 1 起）关联 round（从 0 起）、runId、applications、submittedMs、endedMs。时间戳为 Unix 毫秒。未提交时编号和时间戳为空，outputRows 为记录中的输出行数，不代表已核对 |
| missingMetrics | LOAD、NO_SAMPLES、CLUSTER、QUEUE、TRUNCATED、GAPS 等资源缺失标识，详见各轮 reasons。资源缺测不抹去可验证的时间差 |

时间对象含 value、unit=ms、source=PLATFORM、estimated=false、reason。无值时 value 为 null。waitBeforeSubmit 为从首项提交到本项提交的间隔，duration 为本项结束减提交，delivery 为本项结束减本轮首项提交。各比较对象含 serial、parallel 两个独立中位数及 savedMs（A−B）。正值表示 B 更短，负值表示 B 更长。不可比时两侧 value、savedMs、speedup、reduction 均为 null，仍返回已有逐轮观测。

resources 返回 periodMs、points、truncated、gaps 和 cluster、queue。内存 memoryMB 与核数 vcores 独立取峰值，memoryPoints 和 corePoints 分别统计有效值。间隔超过 1.75 个周期或时钟异常记一次缺口，包括有采样的轮次首尾，截断时不推断开头。无采样时峰值为空并注明原因。

沿用 `GET /api/v1/work/experiments/{id}/report` 的 history / v1 JSON 合同。用户选择「导出与复跑对照」后由浏览器将当前实验快照和报告投影到白名单字段，选对照时多读一份报告。界面检查实验编号、固定位置、输入摘要和版本、应用顺序、运行编号与时间。快照错位、缺少证据位置或对照读取失败时停止导出，不能悄悄变成单份报告。生成文件本身没有远程请求，不改变作业或 HBase 状态。

本机原始接口含关联编号，不能直接作分享文件。HTML、CSV、JSON 文件只在本机下载。文件定义见[数据设计](05-数据库设计.md)。

## 自动并发优化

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

工作台新建搜索和复跑用 `BATCH`，单项时限为空。没有 `critical` 的方案若请求 `CRITICAL` 或单项时限，返回 `BAD_SEARCH`。旧方案的历史评分仍按原规则回读。并发数为 1 至作业数，至少两档且包含基线。重复 2 至 5 次，单轮时限为 1 至 86400 秒，总时限为 1 至 604800 秒，轮数预算为 1 至候选数乘重复数再加 2，收益阈值为 0 至 50 的整数百分比。冲突返回 409。BAD_CANDIDATES、BAD_SEARCH、BAD_DEADLINE 表示参数无效。NEED_VERIFIED、POLICY_CHANGED、NOT_RECOMMENDED、SOURCE_CHANGED、INPUT_CHANGED、EXPERIMENT_ACTIVE、RUN_ACTIVE 分别表示缺核验、版本过期、无有效建议、客户端变化、数据变化、工作区占用和仍有在途作业。

## HBase 同步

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
| GET /sources/{id} | scope | 按来源的固定键回读已核验记录 |

source 包括 id、name、experiment、ended、rounds，后者是按轮分组的运行编号。ticket 及时间字段见[数据库设计](05-数据库设计.md)。行包括 key、毫秒版本 version 和以「列族:列名」为键的文本 cells。回读核验的 MATCH 为行和本机固定载荷一致，MISMATCH 为有载荷但不一致，UNKNOWN 为缺少本机载荷。只在完整读取成功后给出核验状态。

业务失败返回 409 和 code。HB_URL、HB_VERSION、HB_SCHEMA 分别表示地址、版本和表结构异常。HB_DENIED、HB_OFFLINE、HB_TIMEOUT、HB_HTTP、HB_RESPONSE 表示网关拒绝、不可达、超时、其他 HTTP 错误或非法响应。HB_KEY、HB_RANGE、HB_ROW_MISSING 标识行键、时间区间和缺行。发送时 HB_MISMATCH 或 HB_VERSION_CONFLICT 不能标记已验证。切换目标或客户端返回 SOURCE_CHANGED。

`GET /api/v1/work/hbase/sources/{id}?scope=当前目标标识` 仅用于已核验的实验或单次运行。id 取同步记录的 id。按当前目标下已保存的完整键分批读取 HBase，每批最多 16 行，按平台提交时间升序返回 `{rows, truncated: false}`。一次实验中的 MR、Hive 和各轮应用均在其中。无需指定时间范围，不受范围扫描 100 行上限影响。

返回的每行都是此次网关读取的结果，结构同上方的范围查询。对比时要求全部行键、列和值及时间版本一致。没有对应的已核验任务或载荷返回 409 HB_UNVERIFIED。结果缺行、多行或不一致返回 HB_MISMATCH，网关失败返回对应的业务错误。请求不发起补写，不修改本机核验状态。
