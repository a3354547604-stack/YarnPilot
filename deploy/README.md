# YarnPilot · Docker 离线安装

> 开发分支 alpha.14 的实验和优化要求管理服务容器可直接读取 ResourceManager 及目标队列的实时指标。默认按独立集群检查，持续繁忙或缺少指标时不提交新轮。参见[服务配置](../server/README.md)。下述稳定发行包仍以其附带说明为准。

从 [Releases](https://github.com/a3354547604-stack/YarnPilot/releases) 下载带有 `docker-linux-amd64.zip` 后缀的离线包和同名 `.sha256`。本包面向 x86-64 Linux 容器。Windows x64 可使用 Docker Desktop 的 Linux 容器。需要 Docker Engine 和支持 `up --wait` 的 Compose v2 或更新版。启动时无需访问镜像仓库，也不用安装 Java、Node.js 或 Maven。

在下载目录核对 SHA-256 后解压到独立目录。Linux 可执行 `sha256sum -c 文件名.zip.sha256`，Windows PowerShell 可执行 `Get-FileHash 文件名.zip`，对照校验文件首列。请将文件名替换为实际下载名称。

## 首次运行

- Windows 使用 Docker Desktop 时双击解压目录的 `start.cmd`。
- Linux、macOS 或仅在 WSL 内安装 Docker 的用户，在 Docker 所在终端进入解压目录，运行 `sh start.sh`。本次在 WSL 2 的 x86-64 Linux 引擎上验证。

脚本会导入 `yarnpilot.tar` 并等到 API 可用。也可手动执行以下两条命令。

```sh
docker load -i yarnpilot.tar
docker compose up -d --wait
```

打开 [YarnPilot](http://127.0.0.1:8080/)。端口冲突时，在同一目录新建 `.env`，单独写一行 `YARNPILOT_PORT=18080`，再运行启动脚本并打开 [18080 端口](http://127.0.0.1:18080/)。可用 `docker compose ps` 和 `docker compose logs --tail 80` 排查启动问题。

## 连接实际集群

本包提供单用户管理平台、Java 21 和 SSH 客户端。每位开发者使用自己的本机实例。没有附带 Hadoop、Hive、历史数据库或任何密钥。未配置集群时页面会提示接入。

1. 监控时在「设置」填写从容器能访问的 ResourceManager 根地址，例如 `http://rm.example.org:8088`。容器里的 `127.0.0.1` 指容器自身。Docker Desktop 可尝试 `host.docker.internal` 访问宿主机。若集群只在宿主回环监听，优先按下一节加入已有的可信实验网络。
2. 提交作业时选择 SSH 模式，使用已装好 Hadoop 客户端和 JDK 的普通用户、可写的专用 HDFS 目录和该执行端可访问的 ResourceManager 地址。两个地址必须指向同一集群。容器没有本地 Hadoop CLI。
3. 在容器的 `/var/lib/yarnpilot/keys` 目录提供同名的 `别名.id` 和 `别名.hosts`。前者为专用私钥，后者是已独立核实的 OpenSSH known_hosts 记录，非默认端口用 `[主机]:端口`。可只读挂载专用目录，确保私钥属于 UID 10001 且权限为 0600。WSL 用户建议从 Linux 文件系统挂载，避免 Windows 目录映射的宽松权限导致 SSH 拒绝加载密钥。不要挂载整个个人 SSH 目录或 Docker 套接字。
4. 填写密钥别名，先做环境检查，再启用作业管理。仅浏览监控时可跳过这三步。

## 可选的网络与密钥

如需连接同一 Docker 引擎中的实验集群，可在解压目录增加 `compose.override.yaml`。将示例中的网络名改为已有的可信集群网络名，`./keys` 替换为专用密钥目录。仅监控时删去整个 `volumes` 项。运行 `docker compose up -d --wait` 使配置生效。

```yaml
services:
  yarnpilot:
    networks: [default, cluster]
    volumes:
      - ./keys:/var/lib/yarnpilot/keys:ro
networks:
  cluster:
    external: true
    name: yp-lab
```

使用仓库的实验网络时，监控地址可以填 `http://master:8088`。SSH 客户端容器地址为 `yp-lab-client`，端口 `2222`。主机记录须与该名称和端口一致。浏览器打开 YARN 原生详情时也要能够解析目标主机。只接入受信网络，网络内其他容器可能直接访问本服务。

## 保存、升级和回退

- 这是免登录本机服务。保持端口映射中的 `127.0.0.1`，不要发布到公网或共享网络。
- `docker compose stop` 停止，`docker compose up -d --wait` 再次启动。配置、实验历史与作业数据库保存在命名卷。普通 `docker compose down` 会保留数据，切勿加 `-v` 清理数据卷。
- 发布包默认项目名为 `yarnpilot`，源码构建项目为 `yarnpilot-dev`。同一引擎中的不同发布包默认共用正式数据卷。需要隔离时在各自的 `.env` 中设置不同的 `COMPOSE_PROJECT_NAME` 和 `YARNPILOT_PORT`。
- 升级前等真实作业与实验结束，停服并备份完整数据卷和单独挂载的密钥目录。保留旧包。升级时只启动一个版本，回退时使用匹配的旧包与旧备份，不能撤销外部 HDFS、HBase 的写入。不要把备份或私钥提交到 Git。
