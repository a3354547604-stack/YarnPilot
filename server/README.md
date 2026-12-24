# YarnPilot 本机服务 · v0.5.1

[构建和运行](#构建和运行) · [配置与检查](#配置与检查) · [作业执行端](#作业执行端) · [验证](#验证) · [打包镜像](#生成-docker-离线包)

只需安装和运行时，请从[使用指南](QUICKSTART.md)开始。

AM 预估读取已检查客户端的内存申请和分配步长，旧配置需重新检查并保存才有提示。服务不会修改调度器。报告增量见[API](../docs/architecture/06-API接口文档.md)。

## 独立集群实验的服务参数

通常保留默认值。需要调整时，在 `java -jar` 的 `-jar` 前传入 JVM 系统属性，例如 `-Dyarnpilot.environment.timeout-ms=90000`。`yarnpilot.environment.samples` 默认 3，范围 3–10。`yarnpilot.environment.interval-ms` 默认 2000，范围 500–10000。`yarnpilot.environment.timeout-ms` 默认 60000，最小为样本数乘间隔，最大 600000。非法范围会拒绝初始化。避免在运行中更换策略。请确保能读取同一 RM 的 info、scheduler 和 metrics，检查队列名称能否唯一定位。参见[策略和限制](../docs/decisions/006-实验环境与结论可信度.md)。

保存客户端时支持校验页面所见的连接、集群编号和当前绑定版本，避免长时间检查覆盖另一页的停用或重配。停用后保留按连接隔离的本机历史查询和导出。原有 SQLite 表无需迁移。详见[客户端接口](../docs/architecture/06-API接口文档.md)。

运行列表支持可选的 `includeOrigin=true`，由 RunHistory 关联当前连接的实验和优化轮次。[接口文档](../docs/architecture/06-API接口文档.md)列出字段含义。文件存储和执行保护见[决策 002](../docs/decisions/002-HDFS文件管理与执行输入保护.md)。升级前请先备份。

本版沿用原有 JSON 分析接口。浏览器负责脱敏与导出，JAR 不保存下载副本。服务返回的原始 JSON 含本机索引和应用标识，请使用[下载入口](QUICKSTART.md#导出与复跑对照)生成分享材料。

已结束实验通过 [report 接口](../docs/architecture/06-API接口文档.md)从当前连接的本机快照重算。此请求不提交作业、不读写远端服务、不依赖已配置的 HBase。既有 HBase 后台同步仍按原设置运行。

通过 HBase 2.x REST 同步应用指标与实验采样，默认关闭。启用后由后台读取本机终态、持久化待同步任务、分批写入并回读。一个数据目录只运行一个服务实例，详见[网关部署](../lab/README.md#可选的单机-hbase-实验)。

在同一进程运行[实验调度器](../docs/architecture/04-系统架构设计.md)，持久化至原作业数据库。每个数据目录同时只启动一个进程。降级前等待所有实验结束，详见[使用指南](QUICKSTART.md)。

Spring Boot 服务同时提供前端页面、偏好设置、SQLite 连接档案和 ResourceManager 只读检查与实时采集。另提供 [作业 API](../docs/architecture/06-API接口文档.md)。启用作业客户端后可执行真实作业与数据管理。浏览器直接打开 web/dist/index.html 时会提示启动本机服务。

## 构建和运行

只需要启动项目时，可在仓库根目录使用 `docker compose up -d --build --wait`，或加载对应版本的[离线镜像](../deploy/README.md)。宿主机无需额外安装 Java、Maven 或 Node.js。下面的步骤用于原生构建。

本轮在 Windows 测试了 Java 21、Maven 3.9.11、Node.js 24 和 npm。请在独立源码目录构建。`mvn clean` 会清理 server/target，旧包、验收截图和离线演示页请先另行保存。构建前确认 `java -version`、`mvn -v` 均使用 Java 21。以下命令从仓库根目录执行，先构建页面，再将最新页面打入 JAR。

```sh
cd web
npm ci
npm run build
cd ../server
mvn clean package
cd ..
java -jar server/target/yarnpilot.jar
```

前端完成 `npm ci` 和构建后，保留 `web/node_modules` 以便提取许可文件。服务构建后，在仓库根目录用 PowerShell 执行 `./server/package.ps1`，将 JAR、Windows 启动脚本、[使用指南](QUICKSTART.md)、实验脚本及 `licenses` 目录打包为 `server/target` 下的版本化 ZIP。脚本核对 JAR、Maven、Web 包、页面版本与指南标题，比较嵌入页面和 web/dist/index.html 的 SHA-256。任何一项不一致时先重新构建。打包只收录列出的文件，并在 ZIP 旁生成同名 .sha256 文件。请将已有同名包另行归档后再打包。运行包不含 Java、集群镜像、密钥或数据库。

构建完成后 Windows 也可双击根目录的 [start-yarnpilot.cmd](../start-yarnpilot.cmd)。脚本优先使用 YARNPILOT_JAVA_HOME，其次读取可选的本机文件 `%LOCALAPPDATA%\YarnPilot\build\java-home.txt` 第一行所写的 JDK 根目录，再尝试 JAVA_HOME 和 PATH。首次构建需要下载依赖，后续启动已构建的 JAR 只需要 Java 21。

服务启动后打开 [本机设置页](http://127.0.0.1:8080/#settings)。进程在启动终端中运行，用 Ctrl+C 停止。重新构建前先停止服务，避免 Windows 锁定 JAR。端口冲突时设置环境变量 `YARNPILOT_PORT` 并按新端口访问。只在本机使用，不要将未鉴权的服务暴露给其他主机。

## 配置与检查

1. 填写连接名称和 ResourceManager 的 Web 根地址，保留协议和实际端口，去掉页面路径。当前只支持一条连接，不接受用户名、密码、查询参数或 URL 片段。
2. 「测试连接」只检查表单中的地址。「保存并检查」会保存格式有效的配置，即使目标此时不可用。保存后重启服务会重新检查。「清除连接」经二次确认后只删除本地配置。更换服务根地址会生成新连接编号，旧监控标签页在下一次采集时提示刷新。
3. 检查使用 [Hadoop ResourceManager REST API](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/ResourceManagerRest.html)，只请求集群信息，不跟随重定向。检查与单次采集各有 4.5 秒预算。检查成功只表示能取得集群 ID。
4. 保存后点击「查看实时监控」，或访问 [实时概览](http://127.0.0.1:8080/#overview)。服务读取 info、metrics、nodes、scheduler、apps，不转发浏览器凭据。见 [采集接口](../docs/architecture/06-API接口文档.md) 与 [实验环境](../lab/README.md)。未配置连接时，主页会引导用户前往设置。
5. 语言和主题自动保存到本机 SQLite。存储失败时页面提供重试入口。玻璃参数仍由浏览器本地保存。

默认数据文件为用户主目录下的 `.yarnpilot/settings.sqlite`。可设置 `YARNPILOT_DATA_DIR` 指向独立可写目录。测试使用临时目录，不复用个人配置。备份、回退和表结构见 [数据库设计](../docs/architecture/05-数据库设计.md)。

## 作业执行端

使用 Linux 普通用户，提前创建该用户可读写的独立 HDFS 目录。Bash 非交互环境需要能运行 curl、GNU coreutils、Java、javac、jar、hadoop、yarn、hdfs。Hive 模板另需可用的 Hive CLI。必要时在执行端用户主目录创建 `.yarnpilot-env`，仅由本机维护者设置可信的环境变量。平台不会从网页接收命令。客户端编译的工具和每条作业的日志存放在该用户的 `.yarnpilot-client` 目录。

- SSH 使用服务端可执行的 OpenSSH 客户端。在数据目录的 keys 下存放 `别名.id` 和 `别名.hosts`。前者为专用身份文件，后者为经可信渠道核对的 OpenSSH known_hosts 文件。仅允许本机账户读取私钥。使用非交互密钥认证。网页只填写别名，主机密钥未登记或不一致时拒绝连接。
- 本地模式默认在服务所在机器启动 `bash -s`。Windows 的 WSL 实验方案在数据目录创建 `local-client.json`，内容为本机维护者控制的固定启动参数数组，最后通过标准输入执行随包提供的脚本。具体配置见 [实验集群](../lab/README.md)。
- 设置中的监控地址供服务访问，作业客户端中的 ResourceManager 地址供执行端访问。两者可能不同，必须返回同一集群 ID。每次访问工作区还会核对 Hadoop 配置所指的集群和文件系统。若集群 ID 改变，重新检查连接和工作区后再启用，避免混用上次启动的输入目录和运行状态。

## 生成 Docker 离线包

维护者需要 Python 3.11 以上、Docker BuildKit、Compose 和已经核准的原生 ZIP 及同名 `.sha256`。从仓库根目录执行以下命令，按实际发布版本替换文件名。

```sh
python3 deploy/package-image.py server/target/YarnPilot-0.5.1.zip
```

脚本核对 ZIP 摘要、JAR 和页面版本，只向 Docker 发送必要的镜像配置、原版 JAR 和第三方声明。运行镜像在随机项目、回环端口和临时卷中通过健康检查后才生成离线包。发布使用独立的 `YarnPilot-版本-docker-linux-架构.zip` 和同名 `.sha256`。如需从其他受信源取得基础镜像，可设置 `BASE_REGISTRY`。已有同名离线包时请先归档。只发布经过真实测试的架构，上传后重新核对 GitHub 附件的 SHA-256。

## 验证

在 server 目录执行 `mvn test` 验证数据库初始化、配置校验、服务重启、采集中连接变更、异常响应分类与本机访问限制。构建 JAR 后在 web 目录执行 `npm run test:settings`，用本机 Chrome 和测试端点完成前后端联调。测试会自行申请临时端口。前端开发时可将 YARNPILOT_API 设为本机 Spring Boot 服务的根地址再运行 `npm run dev`，未指定时仅显示启动提示和外观设置。
