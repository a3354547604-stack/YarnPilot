# WSL 2 中的 Hadoop 演示集群

## 三个工作节点

在仓库根目录的 WSL 终端运行 `LAB_WORKERS=3 bash lab/cluster.sh up`。新建默认仍为两个 worker，若已存在同前缀的 worker3，up、stop 会包含它并核对项目标签，保留容器及数据。已有集群的 up 不改变调度器比例。停服前核对其他用户和正在运行的作业。不要直接删除 DataNode。实际可调度容量、队列 AM 限制和物理资源应分别核实，同机三个容器共享物理内存和磁盘。见[三节点实测](../plans/v0.5.1/ACCEPTANCE.md)。

在 WSL 终端进入仓库根目录，保持发行版和 Docker Engine 运行。实测已有本地镜像 `hadoop336:1.0`，含 Java 8、Hadoop 3.3.6、Bash、curl、nobody 用户，已设置 JAVA_HOME、HADOOP_HOME 和 Hadoop 命令路径，支持直接执行 sleep。仓库不含镜像。其他兼容镜像可通过 HADOOP_IMAGE 指定，未验证。

```bash
docker image inspect hadoop336:1.0 --format '{{.Id}}'
bash lab/cluster.sh up
bash lab/cluster.sh job
# 可选，运行与 v0.2 浏览器演练同输入的原生词频对照
bash lab/cluster.sh baseline
# 演示结束后按需停止
bash lab/cluster.sh stop
```

- 一个 master 运行 NameNode 和 ResourceManager，两个 worker 各运行 DataNode 和 NodeManager。等待两个节点 RUNNING，确认 Live datanodes 为 2。可查看容器 /tmp/logs 排查启动问题。
- 默认独立网络和容器前缀 yp-lab。首次创建前可设置 LAB_NAME、RM_PORT 和 HDFS_PORT。相同 LAB_NAME 会复用容器及其原端口和配置。仅操作带有对应项目标签的容器。若默认端口已被其他容器占用，先选不同的 LAB_NAME 和两个可用端口，后续 up、job、baseline 和 stop 均沿用该名称。
- 仅在回环地址发布 [YARN](http://127.0.0.1:18088/cluster/cluster) 和 [HDFS](http://127.0.0.1:19870/)。在 YarnPilot 设置中保存 `http://127.0.0.1:18088`，对照集群 ID。Windows 侧需启用 WSL 的 localhost 转发。无 Kerberos，仅用于本机可信实验。内部主机链接在 Windows 上可能无法访问。
- job 通过 Hadoop 客户端在独立 HDFS 目录提交 WordCount，打印路径并断言 blue 为 3、red 为 1。baseline 同样提交独立作业，写入两行 blue blue 与 green，断言 blue 为 2、green 为 1。两种命令均打印 HDFS 工作目录和 master 容器内的独立客户端日志名。这两条命令均由实验脚本提交，独立于网页作业记录。
- stop 保留容器，up 可重新启动。HDFS 文件在容器可写层，删除容器会丢失数据，ResourceManager 重启后集群 ID 及应用历史可能变化。若 Windows 重启或 WSL 停止，先恢复 Docker 并再次执行 up，再启动 YarnPilot。可在 HDFS 中检查原来的输出目录。

## 多节点实验前的只读检查

从仓库根目录用 Node.js 24 运行。以下地址对应本文的默认端口。换环境时传入实际的 ResourceManager、NameNode HTTP 服务、HBase REST 网关根地址及 CapacityScheduler 叶队列完整路径。仅连接受信任的实验服务。

```bash
node lab/check-topology.mjs --yarn http://127.0.0.1:18088 --hdfs http://127.0.0.1:19870 --hbase http://127.0.0.1:18080 --queue root.default
```

脚本仅发起四个 GET 请求，分别查看运行中的 NodeManager、队列状态和绝对容量、在役 DataNode 与在线 RegionServer。单个接口超时或缺失不影响其他读数。输出为汇总，不打印地址、节点名和服务原文。当前仅支持无需认证的访问，不跟随重定向。

- 退出码 `0` 表示三种服务各自至少上报两个不同的主机名，目标叶队列正在运行，HDFS 已退出安全模式且没有缺失块。这个门槛仅用于本次多节点实验。
- 退出码 `1` 表示有未达标或无法确认的项目。下文的单机 HBase 只有一个 RegionServer，预期会得到此结果，仍可用于单机功能测试。
- 退出码 `2` 表示参数有误。地址中不要携带凭据、查询串或额外路径。

同一宿主机上的多个容器也能有不同主机名。检查通过后仍需核对服务所属集群、HBase 分布式配置和存储位置、具体输入文件的块与实际副本，并用真实作业对照报告和指标。脚本不会启动服务、提交作业或写表。离线测试运行 `node --test lab/check-topology.test.mjs`。

## v0.2.0 作业环境

适用于 Windows、WSL 2 Docker 和上述实验镜像。先完成 up 并确认两个工作节点正常。本次客户端使用同一镜像内的 OpenSSH Server、Java 8 JDK、Hadoop 3.3.6、Bash、curl 及 GNU coreutils。在仓库根目录的 PowerShell 执行下列命令。

```powershell
.\lab\setup-client.ps1
```

脚本在该实验网络增加独立的 yp-lab-client 容器。容器仅发布回环端口 12222，使用普通账户 pilot，禁用密码、转发及终端。生成的身份文件保存在 YarnPilot 数据目录的 keys 下。脚本从当前 Docker 容器直接读取主机公钥，发现已保存的公钥不同会停止。初次建环境时还会配置 HDFS 用户目录、独立 staging 路径，并在没有既有配置时生成 local-client.json。本地模式通过 WSL 调用该客户端容器，与 SSH 模式使用相同的软件、账户和输入。实验机上的 Windows 服务仍使用 Java 21。

Hive 作业另需 [Apache Hive 3.1.3 二进制包](https://archive.apache.org/dist/hive/hive-3.1.3/apache-hive-3.1.3-bin.tar.gz)。将包置于 WSL 可访问的本地目录，在仓库根目录的 WSL 终端运行以下命令，路径替换为实际值。

```bash
bash lab/hive.sh /path/to/apache-hive-3.1.3-bin.tar.gz
```

安装脚本按 [Apache 发布的摘要](https://archive.apache.org/dist/hive/hive-3.1.3/apache-hive-3.1.3-bin.tar.gz.sha256) 校验，使用该容器 Hadoop 的 Guava 运行 Hive CLI。Hive 未安装时仍可运行 MapReduce。

### 设置页参数

| 字段 | 此实验环境的值 |
|---|---|
| 监控 ResourceManager | `http://127.0.0.1:18088` |
| 执行方式 | SSH 或本地客户端 |
| SSH 主机、端口、用户、密钥别名 | `127.0.0.1`、`12222`、`pilot`、`lab` |
| HDFS 专用工作目录 | `/user/pilot/yarnpilot` |
| 客户端内网 ResourceManager | `http://master:8088` |
| 作业队列 | `default` |

保存监控连接，点「环境检查」后再「检查并启用」。该实验网络没有 Kerberos，请勿直接暴露给其他主机。停服前等待作业完成或确认取消。执行 stop 将停止带本实验标签的客户端及三个集群容器，保留数据。重启 WSL 或 Docker 后，依次执行 up、setup-client.ps1 并重新核对作业客户端。若 ResourceManager 的集群 ID 已变化，旧输入不会自动绑定到新实例，需新建输入版本。原文件仍可在 HDFS 中检查。

### 复验真实作业

每次新建数据需使用唯一的 RunSet，防止同名冲突。ResourceManager 重启后先重新核对客户端，再检查 HDFS 地址、执行用户与工作目录。在隔离环境启用 SSH 后，PowerShell 运行 `.\lab\verify-jobs.ps1 -Prepare`。脚本会发布四份小文件并真实提交五个作业，对每个确认请求重复调用一次，核对终态和应用数。然后在设置中切换并保存本地客户端，执行 `.\lab\verify-jobs.ps1 -Mode local`，验证同输入版本的逐行输出。两次须沿用相同 RunSet，第二次不要加 Prepare。默认样本组名 RC1 用于沿用历史测试文件，新验收可以在两次命令中都加 `-RunSet release020`。测试记录和输入会保留。日常浏览历史无需重跑。

## 可选的分布式 HBase 实验

用于上述专用 Docker 实验网。先启动 Hadoop，确认两个 DataNode 在线、NameNode 已退出安全模式。使用下节同一份 Apache HBase 2.5.16-hadoop3 归档。脚本校验 SHA-512，新增独立的主容器（HMaster、ZooKeeper 和 REST）及两个 RegionServer，数据写入该实验网络的 HDFS `/${LAB_NAME}-hbd`，默认 `/yp-lab-hbd`。请使用空闲的实验命名空间，避免在有其他用途的集群运行。单机网关与分布式网关的数据分别保留。

```bash
bash lab/hbase-distributed.sh up /path/to/hbase-2.5.16-hadoop3-bin.tar.gz
node lab/check-topology.mjs --yarn http://127.0.0.1:18088 --hdfs http://127.0.0.1:19870 --hbase http://127.0.0.1:18480 --queue root.default
bash lab/hbase-distributed.sh shell <<'EOF'
status 'simple'
list
exit
EOF
```

在「设置 → 数据存储 → HBase 同步设置」检查并启用分布式网关。默认只映射到 `http://127.0.0.1:18480`，可在首次创建前指定 `HBASE_DIST_PORT`，后续沿用同一端口和 `LAB_NAME`。按实验回读，核对两张表的行数、应用标识和耗时。用下节的 Shell 示例时把脚本名改成 `hbase-distributed.sh`。

停止时先等待作业和同步结束，再暂停同步，执行 `bash lab/hbase-distributed.sh stop`，最后按需停止 Hadoop。重启顺序相反，Hadoop 就绪后执行 `bash lab/hbase-distributed.sh up`，核实集群和表后再恢复同步。保留容器和 HDFS，特别是 ZooKeeper 所在的主容器。实验使用单个 HMaster 和单个 ZooKeeper，共用一台宿主机，无高可用、Kerberos 或跨主机容错保证。

## 可选的单机 HBase 实验

本轮单独运行 HBase 2.5.16-hadoop3，使用内置 ZooKeeper 和容器内文件系统。Hadoop 使用原集群。此组合只用于本机实验，无 Kerberos，不要对外开放网关。已有受信任的 HBase 2.x [REST 网关](https://hbase.apache.org/docs/external-apis/)时，可以跳过脚本，直接填写服务端可访问的根地址。

1. 从 [Apache HBase 下载目录](https://downloads.apache.org/hbase/)或[官方归档](https://archive.apache.org/dist/hbase/)取得 `2.5.16/hbase-2.5.16-hadoop3-bin.tar.gz`，自行核对签名或 SHA-512。安装包和镜像不包含在 YarnPilot 中。脚本首次解压前会核对固定 SHA-512。
2. 在 WSL 的项目根目录执行下列命令。首次启动可通过 HBASE_PORT 调整宿主端口，默认仅绑定回环地址。容器名为 LAB_NAME 加上 `-hbase`，与 Hadoop 启停分开。后续启动无需再传安装包。

```bash
bash lab/hbase.sh up /path/to/hbase-2.5.16-hadoop3-bin.tar.gz
curl -H 'Accept: application/json' http://127.0.0.1:18080/version/cluster
```

3. 在 YarnPilot 启用作业客户端，打开「设置 → 数据存储 → HBase 同步设置」，检查上面的网关根地址并确认启用。核对两张表名并同步一组实验。在 Shell 中把下方 ID 和时间替换成页面显示的实际值。行键时间是 UTC，网页筛选使用浏览器本地时区。

```bash
bash lab/hbase.sh shell <<'EOF'
list
count 'cf_job_metrics_123'
count 'cf_resource_samples_123'
scan 'cf_job_metrics_123', {STARTROW=>'MR#20261219T000000000Z#', STOPROW=>'MR#20261220T000000000Z#', LIMIT=>5}
get 'cf_job_metrics_123', 'MR#20261219T230630197Z#application_123_0001'
exit
EOF
```

4. 停用前在页面暂停同步，执行 `bash lab/hbase.sh stop`。执行 `bash lab/hbase.sh up` 再恢复同步。停止保留数据，删除容器会丢失该容器内的表。需要长期留存时请另行备份。本版没有验证分布式 HBase、Kerberos 或多用户部署。
