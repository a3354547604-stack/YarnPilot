# YarnPilot

**Hadoop YARN 作业管理与性能分析工作台**

在浏览器里查看集群状态，向 HDFS 上传输入文件，提交 MapReduce 或 Hive 作业。YarnPilot 会记录每次运行的输入、耗时和输出，帮你判断作业慢在排队还是计算，以及增加并发能否缩短整批作业的完成时间。

[下载稳定版](https://github.com/a3354547604-stack/YarnPilot/releases/tag/v0.5.1) · [文档导航](docs/README.md) · [使用指南](server/QUICKSTART.md) · [Docker 部署](deploy/README.md) · [更新日志](CHANGELOG.md) · [路线图](ROADMAP.md)

> **v0.5.1**　作业提交前核对输入和队列，运行时查看排队原因，结束后对照串行与并发的整批耗时。在「作业中心 → 性能实验 → 性能分析」可查看不同作业的 YARN 应用在启动后是否有重叠。旧文件原位保留。[查看验收记录](plans/v0.5.1/ACCEPTANCE.md)

## 并发上限翻倍，能快多少？

假设一批作业里有一份报表必须按时交付。你关心的可能是这份报表什么时候能拿到，也可能是最后一个作业什么时候结束。这两个指标会给出不同的答案。

![并发上限从 1 调到 2，关键作业耗时从 39.037 秒降到 20.630 秒，整批用时从 39.037 秒降到 38.676 秒](docs/readme/timing.svg)

在这次复测里，**关键作业提前了 18.407 秒，整批只提前了 0.361 秒**。如果只看整批耗时，就容易错过关键作业的变化。

在当前版本，打开「性能分析 → 逐项比较 → 轮内总耗时」即可查看每项作业从本轮开始到完成用了多久。自动优化按整批用时评估。

图中的数据来自 [v0.5.0 的两轮独立复测](plans/v0.5/ACCEPTANCE.md)，环境为 WSL 2 Docker 上的 Hadoop 3.3.6，一主两工作节点。结果仅代表当时的输入和集群负载。

## 在工作台里能做什么

| 你想知道 | 从哪里看 |
| --- | --- |
| 集群还有多少资源？ | **集群概览、资源监控**显示节点状态、队列分配和等待中的应用。采集失败时可以查看最后一次有效读数。 |
| 这次作业用了哪份数据？ | **数据管理**可预览输入，核对 HDFS 路径、大小和 SHA-256。**运行记录**里能找到运行参数、日志、关联的 YARN 应用和输出。 |
| 慢在排队还是执行？ | **性能实验**对照串行和并发两轮的时间轴，结合队列等待、应用耗时和资源采样定位差异。 |
| 同时跑几个作业合适？ | **自动优化**按你设定的轮数和时间预算试跑，核验输出并独立复测。没有足够证据时保留原方案。 |

并发上限决定 YarnPilot 最多允许多少个作业同时处于已提交、未结束的状态。采用建议只会新增实验方案版本，集群调度器配置保持不变。[了解优化规则](server/QUICKSTART.md#自动并发优化)

## 快速开始

### 直接使用稳定版

选择一种安装方式。两个包都需要接入已有 Hadoop 集群。下载后对照 [SHA256SUMS.txt](https://github.com/a3354547604-stack/YarnPilot/releases/download/v0.5.1/SHA256SUMS.txt) 核对文件。升级前请先[停服并备份](server/QUICKSTART.md#退出与回退)。

| 运行方式 | 下载 | 如何启动 |
| --- | --- | --- |
| Docker 离线镜像 · Linux amd64 | [Docker ZIP](https://github.com/a3354547604-stack/YarnPilot/releases/download/v0.5.1/YarnPilot-0.5.1-docker-linux-amd64.zip) | 准备 Docker 和 Compose。Windows 启动 Docker Desktop 后双击 `start.cmd`，Linux 或 WSL 在解压目录运行 `sh start.sh`。 |
| 本机 Java 21 | [原生 ZIP](https://github.com/a3354547604-stack/YarnPilot/releases/download/v0.5.1/YarnPilot-0.5.1.zip) | Windows 双击 `start-yarnpilot.cmd`，或在解压目录运行 `java -jar server/target/yarnpilot.jar`。 |

启动后打开 [本机工作台](http://127.0.0.1:8080/)。默认地址只允许本机访问。工作台采用单用户免登录模式，请勿直接暴露到公网。

### 从源码运行 v0.5.1

准备好 Git、Docker 和 Compose。首次构建需要联网。工作台不包含 Hadoop 集群，可接入已有环境或[搭建本地测试集群](lab/README.md)。

```sh
git clone --branch v0.5.1 --single-branch https://github.com/a3354547604-stack/YarnPilot.git
cd YarnPilot
docker compose up -d --build --wait
```

已有 v0.5.1 源码时，在仓库根目录运行最后一行即可。

### 接入你的集群

1. **查看监控。** 在「设置」保存 ResourceManager 的 Web 根地址，例如 `http://rm.example.org:8088`。换成工作台能访问的实际地址。只查看监控无需 SSH。
2. **启用作业提交。** 点「配置作业客户端」，选择本地或 SSH 执行方式。准备已安装 Hadoop 客户端和 JDK 的执行环境，指定普通用户可写的独立 HDFS 目录，核对集群编号后检查并启用。
3. **按需连接其他服务。** 每日订单汇总需要 Hive。要把应用指标和实验采样同步到 HBase，再配置 HBase REST 网关。下面的词频作业不需要这两项。

> **使用 Docker 时**，容器里的 `127.0.0.1` 指向容器自己。镜像没有内置 Hadoop 客户端，提交作业需要通过 SSH 连接执行端。请按 [网络与密钥配置](deploy/README.md#可选的网络与密钥) 设置。

## 跑通第一个作业

第一次操作可按[词频作业指南](server/QUICKSTART.md#第一次提交词频作业)逐步核对。将下面两行保存为 UTF-8 文本文件 `words.txt`。

```text
blue blue
green
```

1. 在「数据管理」打开 `inputs`，点「上传文件」。选择「词频文本」和 `words.txt`，点「上传至 HDFS」。这一步只写入文件。
2. 选中文件，点「用于作业」，使用「通用词频统计」。填写作业名称，选择队列，点「核对作业」检查输入文件和执行端。点击「确认提交到 YARN」后才会使用集群计算资源。
3. 打开「作业中心 → 运行记录」。成功后应看到 `blue = 2` 和 `green = 1`。如果运行失败，先查看关联应用、日志和本地诊断。

想进一步验证并发效果，可以再准备一份搜索记录，在「性能实验」里同时选择词频统计和电商搜索热词。选 1 组会实际运行 **4 次作业**，串行和并发各跑两项。核验通过后再尝试自动优化。[完整实验步骤](server/QUICKSTART.md#串行与并发实验)

## 开发与维护

[文档导航](docs/README.md)按使用场景组织说明。[版本档案](plans/README.md)汇总各版本的计划、任务和验证结果。

从源码构建的容器和离线包默认使用不同的 Docker 数据卷。需要同时运行时，请错开宿主机端口。升级前停服并备份完整数据目录，回退时使用对应版本的备份。

| 任务 | 文档 |
| --- | --- |
| 构建、调试与测试 | [Web 前端](web/README.md) · [Java 服务](server/README.md) · [实验集群](lab/README.md) |
| 理解实现 | [系统架构](docs/architecture/04-系统架构设计.md) · [数据存储](docs/architecture/05-数据库设计.md) · [API](docs/architecture/06-API接口文档.md) |
| 核对功能和限制 | [功能规格](docs/product/03-功能规格说明书.md) · [验收记录](plans/v0.5.1/ACCEPTANCE.md) · [协作与发布](CONTRIBUTING.md) |
