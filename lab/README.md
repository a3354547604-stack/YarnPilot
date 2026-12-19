# WSL 2 中的 Hadoop 演示集群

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
- job 通过 Hadoop 客户端在独立 HDFS 目录提交 WordCount，打印路径并断言 blue 为 3、red 为 1。baseline 同样提交独立作业，写入两行 blue blue 与 green，断言 blue 为 2、green 为 1。两种命令均打印 HDFS 工作目录和 master 容器内的独立客户端日志名。YarnPilot 自身保持只读。
- stop 保留容器，up 可重新启动。HDFS 文件在容器可写层，删除容器会丢失数据，ResourceManager 重启后集群 ID 及应用历史可能变化。若 Windows 重启或 WSL 停止，先恢复 Docker 并再次执行 up，再启动 YarnPilot。可在 HDFS 中检查原来的输出目录。
