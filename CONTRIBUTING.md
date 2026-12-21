# YarnPilot 协作与版本管理

仓库采用单人维护、AI 辅助的方式。`main` 指向最新稳定版。每个版本从最新的 `main` 独立开发，按产品功能命名。仓库可见性与开源许可单独决定。

## 开始新版本

1. 阅读[路线图](ROADMAP.md)、[开发约定](AGENTS.md)和当版计划，由维护者确认范围。先检查工作区，保留已有改动。
2. 执行 `git fetch origin --prune --tags`，切换到 `main` 后执行 `git merge --ff-only origin/main`。核对本地 `main`、`origin/main` 和最新正式标签指向同一提交。若有分歧，先查明原因。
3. 从该提交创建 `codex/vX.Y-<功能主题>`，首次推送时设置同名上游。例如 v0.4 的基线是 `v0.3.0`，分支为 `codex/v0.4-performance-reports`。同一版本的 alpha、beta、rc 共用该分支，通过阶段标签留存验收节点。

## 版本内开发

每次变更解决一个可验收问题。提交前核对暂存差异、双语文案、数据来源、失败路径和文档。更新 TASKS、ACCEPTANCE 和 CHANGELOG，标明实际命令、结果、证据和未测环境。真实集群验收和模拟测试各自记录。阶段标签不推进 `main`。

## 正式发布

如需附带 Docker 离线镜像，完成原生 ZIP 校验后按[镜像打包步骤](server/README.md#生成-docker-离线包)生成配套文件。镜像和校验文件作为 Release 附件，保留原生 JAR 与 ZIP。大文件不入 Git。发布后按平台和架构回读校验，记录实际覆盖范围。

1. 维护者确认验收结果后，记录待发布提交的 SHA。核对版本号、更新说明、安装与回退、已知限制、许可和敏感信息。确认远端 `main` 是该提交的祖先，正式标签和 Release 没有冲突。
2. 执行 `git switch main`，确认本地与远端主分支一致。用 `git merge --ff-only <验收提交>` 快进到已核对的 SHA，再用 `git tag -a vX.Y.Z -m "YarnPilot vX.Y.Z"` 创建附注标签。执行 `git push --atomic origin refs/heads/main refs/tags/vX.Y.Z` 同步主分支和本次标签。命令中的提交和版本号替换为实际值。
3. 在 GitHub 选择刚推送的标签创建正式 Release，写明主要变化、验证环境、升级与回退方式、已知限制。核对 Release 已发布且未标记为预发布，标签解析出的提交、远端 `main` 和验收提交三者一致。
4. 如果创建 Release 失败，核对远端状态后复用已推送的标签补发。遇到标签指向不同提交或主分支无法快进时，保留现场并排查，禁止覆盖标签或强推。
5. 确认没有未合并提交或待处理的 PR 后，清理本地与远端已完成的版本分支，保留全部阶段标签、正式标签和提交历史。下一版从更新后的 `main` 开始。
