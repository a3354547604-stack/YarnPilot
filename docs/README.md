# YarnPilot 文档

适用版本 **v0.5.1**　[下载与安装](../README.md#快速开始) · [使用指南](../server/QUICKSTART.md) · [已验证的环境](../plans/v0.5.1/ACCEPTANCE.md) · [版本档案](../plans/README.md)

## 第一次使用

| 想完成的事 | 从这里开始 | 如何确认 |
|---|---|---|
| 只看集群状态 | [保存 ResourceManager 地址](../server/QUICKSTART.md#接入集群) | 概览显示本次采样时间，节点与队列符合预期 |
| 提交第一个作业 | 启用本地或 SSH 作业客户端，按[两行文本示例](../server/QUICKSTART.md#第一次提交词频作业)操作 | 在运行记录里看到 `blue = 2` 和 `green = 1` |
| 找输入和输出 | [浏览 HDFS 工作目录](../server/QUICKSTART.md#查找文件和理解队列) | `inputs` 放原始输入，`outputs` 放作业结果，历史记录可回查对应路径 |
| 比较串行和并发 | [新建一组对照实验](../server/QUICKSTART.md#串行与并发实验)，再看[分析](../server/QUICKSTART.md#查看性能分析) | 核对输入和输出，再看整批用时、实际重叠情况和各项等待时间 |
| 测试合适的并发数 | [设定预算并启动优化](../server/QUICKSTART.md#自动并发优化) | 核对候选与基线的独立复测结果。证据不足时保留原方案 |

仅监控无需配置作业客户端。运行实验会实际提交作业，建议使用可独占的测试集群和独立 HDFS 工作目录。Hive 用于每日订单汇总，HBase 用于可选的历史指标同步。

## 常见问题

- **能看到集群，为什么不能提交？** 核对[客户端、执行用户与工作目录](deployment/10-部署指南.md#连接配置清单)。容器连接远端时另看[网络与密钥](../deploy/README.md#可选的网络与密钥)。
- **为什么实验还在等？** 先看[启动前的空闲检查](../server/QUICKSTART.md#为什么实验还没开始)。已提交但仍在排队时，查看[应用的实际运行时间](../server/QUICKSTART.md#两个作业是否一起运行了)。
- **为什么总时间更长？** 从[运行耗时](../server/QUICKSTART.md#查看作业耗时)区分平台等待与应用时间，计算方法见[计时口径](decisions/005-作业耗时口径.md)。
- **升级会影响旧文件吗？** 先读[原位兼容与回退](deployment/10-部署指南.md#原位兼容与回退)。版本升级、迁移预览和文件覆盖各有不同影响。

## 开发和维护

| 主题 | 主要文档 |
|---|---|
| 功能范围 | [项目概述](product/01-项目概述.md) · [产品需求](product/02-产品需求文档.md) · [功能规格](product/03-功能规格说明书.md) · [交互规范](design/07-UI设计规范.md) |
| 代码与接口 | [系统架构](architecture/04-系统架构设计.md) · [数据库](architecture/05-数据库设计.md) · [API](architecture/06-API接口文档.md) |
| 构建与测试 | [前端](../web/README.md#运行) · [后端](../server/README.md#构建和运行) · [WSL 实验集群](../lab/README.md) · [测试方案](testing/09-测试与验收方案.md) |
| 安装与运维 | [原生包](../server/QUICKSTART.md#安装前核对) · [Docker 离线包](../deploy/README.md) · [部署指南](deployment/10-部署指南.md) |
| 协作与排期 | [协作流程](../CONTRIBUTING.md) · [开发计划](project/08-开发计划.md) · [路线图](../ROADMAP.md) · [后续待办](../plans/v0.5.1/FOLLOW_UP.md) |

设计决策解释实现背后的约束。涉及文件写入或性能建议时，请结合相应的验收记录阅读。

- **产品范围**　[001 产品与执行边界](decisions/001-产品与执行边界.md)
- **存储**　[002 HDFS 文件与执行输入](decisions/002-HDFS文件管理与执行输入保护.md) · [003 文件归属与异常恢复](decisions/003-文件归属与执行异常处理.md) · [004 只读存储盘点](decisions/004-只读存储盘点.md)
- **实验**　[005 耗时口径](decisions/005-作业耗时口径.md) · [006 实验环境与结论可信度](decisions/006-实验环境与结论可信度.md)

[课程要求对应表](testing/11-课程要求对应表.md)单独用于教学演示。产品排期以路线图为准。
