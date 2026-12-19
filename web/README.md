# YarnPilot Web · v0.1-alpha.3

完整的连接管理与配置持久化需要启动 [本机服务](../server/README.md)。前端使用 React、TypeScript、Vite、Tailwind CSS、i18next 和 ECharts，沿用 [山湖设计](../docs/design/07-UI设计规范.md) 的本地字体、壁纸、样式与动效。请保留仓库里的 docs/design 目录。

## 运行

本轮使用 Node.js 24 和 npm。在 web 目录执行下列命令，依赖版本由 package-lock.json 锁定。

```sh
npm ci
npm run dev
```

开发时打开终端显示的本机地址。运行 `npm run build` 会先检查类型，再生成可离线打开的 `dist/index.html`，该文件是构建产物，不纳入 Git。现场使用这份文件即可，不需要启动服务或虚拟机。

## 两分钟演示

1. 在设置中选择「队列积压」，点「前往概览」。集群还剩 8 GiB，production 已使用全部 24 GiB 配额，显示 3 个应用等待。
2. 点 production → 查看等待应用。点 SalesByCategory 查看 6 GiB 申请量和 0 GiB 分配量。排队与配额占满同时出现，模拟样本不能证明唯一原因。
3. 关闭详情，在搜索框输入 sku，再清除筛选。到节点监控查看 worker-04 缺失的健康报告。
4. 回到概览，切换到 5 分钟窗口，可用左右键和图例右侧的表格核对采样。切至「采集过期」观察最后采样时刻冻结，再切「离线」并恢复模拟连接。切到「空闲」可核对零值和空列表。选择「加载中」后会停在该演示状态，手动选择其他场景退出。

默认模拟时钟从 14:30:00 UTC+8 开始。每五秒推进一次采集时间和未完成应用耗时，每分钟更新趋势窗口。各场景资源占用是固定示例。玻璃参数沿用浏览器本地存储。刷新后模拟场景和筛选条件重新初始化。通过本机服务打开时从 SQLite 恢复语言、主题和连接配置，离线版只提供模拟演示。

## 复验

```sh
npm test
npm run build
npm run test:e2e
```

单元测试使用 Node.js 内置测试运行器。浏览器测试在本机 Chrome 中直接打开构建后的离线文件，需先执行构建。也可用环境变量 BROWSER_CHANNEL 指定已安装的 Playwright 浏览器通道。
