# YarnPilot Web · v0.5.1

实时监控、连接管理与配置持久化需要启动 [本机服务](../server/README.md)。前端使用 React、TypeScript、Vite、Tailwind CSS、i18next 和 ECharts，沿用 [山湖设计](../docs/design/07-UI设计规范.md) 的本地字体、壁纸、样式与动效。请保留仓库里的 docs/design 目录。

Vite 从 package.json 的 version 生成页面元数据 `meta[name="yarnpilot-version"]`。变更版本后请重新运行前端构建，再构建服务，打包脚本会校验两者是否一致。

## 运行

本轮使用 Node.js 24 和 npm。在 web 目录执行下列命令，依赖版本由 package-lock.json 锁定。

```sh
npm ci
npm run dev
```

开发时打开终端显示的地址。`npm run build` 先检查类型，再生成 `dist/index.html`。通过本机服务访问页面，或在启动 Vite 前将 `YARNPILOT_API` 指向可信的本机服务。直接打开单文件、未配置代理的开发或预览页面只提供本机服务启动提示和外观设置，不请求集群或生成读数。

## 实时监控

在本机服务的设置中保存连接，点「查看实时监控」。在[实验集群](../lab/README.md)提交 WordCount，监控页约每 5 秒刷新，设置页暂停自动采集。过期时核对最后采样时间，恢复后曲线留出采集中断时段。趋势只保留当前页面会话的最近 30 分钟，刷新、修改连接或集群 ID 改变会清空。应用列表最多显示本次返回的 100 项，详情显示打开时的快照。构建 JAR 后运行 `npm run test:settings` 复验。

## 真实作业

真实作业要求服务已启用客户端。进入[数据管理](http://127.0.0.1:8080/#data)，在 `inputs` 点「上传文件」，选择格式后点选或拖入本地文件，可单独修改 HDFS 文件名。需要可复现输入时展开「生成实验输入」，核对行数和种子后点击「生成并写入 HDFS」，再从对应模板进入核对页。[运行记录](http://127.0.0.1:8080/#runs) 支持筛选、恢复选中记录、查看日志和沿用参数新建作业。仍须核对执行端、输入文件、队列及输出路径并确认提交。

未配置连接时，业务页面统一引导用户前往设置。旧书签中的 `source` 参数会移除，保留页面、实验与作业标识。仅保存 ResourceManager 地址即可查看应用、节点和队列。采集失败时显示故障信息，已有有效采样则保留其时间与读数。

## 页面与组件

保存连接后提供完整导航。没有作业客户端时可浏览模板、运行历史、实验和优化结果，配置入口跟随需要执行的任务。客户端检查、确认启用、编辑和停用分开处理。运行 `npx playwright test access.spec.ts` 验证入口坐标、状态切换、操作请求与配置后返回。

[ClusterContext](src/ClusterContext.tsx) 显示当前连接、最近采样及客户端配置。它复用已有采样，不主动探测服务。应用列表从监控响应的可选 `run` 获取作业名与运行 ID。运行 `npx playwright test cluster-context.spec.ts` 检查标题、菜单、历史返回和窄屏列表。

工作台的下拉菜单使用 [GlassSelect](src/GlassSelect.tsx) 和 [共享样式](src/glass-select.css)。用 `value`、`options` 和 `onChange` 传递字符串或数值，缺失时提供 `placeholder`。空字符串可作为「全部」的真实选项。用原生标签或 `aria-label` 命名控件。构建后运行 `npx playwright test glass-select.spec.ts` 验证键盘、触屏和视口定位。

「运行记录」使用带来源的运行列表，来源筛选和状态筛选均在本地完成。单次作业可沿用参数，有不同草稿时先询问。关联的实验与优化链接在新标签页打开。文件页按[功能规格](../docs/product/03-功能规格说明书.md)展示可关闭的详情面板。

默认主题为「潮汐」。主导航位于顶部。点击模块，或按住拖动并在目标项上松手。移到导航外松手可取消。在右上角「玻璃调节」试用不同预设。在「设置 → 外观 → 主题」切换「潮汐」和「山湖」，浏览器记住选择。设置页保留当前布局，支持在壁纸淡入时再次切换。浅色和深色由「外观模式」控制。参见[设计规范](../docs/design/07-UI设计规范.md)和[组件来源与维护说明](src/vendor/liquid-glass/README.md)。

在性能分析页选择「导出与复跑对照」。所有下载共用 reportExport.ts 的字段白名单，reportDocument.ts 生成中英文离线报告，ReportTools.tsx 管理对照读取与本地下载。浏览器使用已加载的本机快照。选择其他实验时额外读取该报告，不发送用户资料。运行 `npm test` 核对字段与格式，`npm run test:settings` 覆盖浏览器下载。

「作业中心 → 性能实验」选中已结束实验后，可在回放与分析间切换。复制分析页地址会保留 `experiment`、`view=analysis` 和 `#experiments`。无匹配连接或历史时不能恢复数据。分析页提供中英文和明暗模式，测试覆盖回放、刷新、缺少证据与作业跳转。

在「设置 → 数据存储」配置 HBase 同步，在「资源监控 → [历史指标](http://127.0.0.1:8080/#metrics)」查询网关。网关不可用时，页面保留失败原因，本机运行记录仍可独立查看。浏览器测试使用隔离的模拟网关响应，真实回读见[验收记录](../plans/v0.3/ACCEPTANCE.md)。

启用作业客户端后进入[性能实验](http://127.0.0.1:8080/#experiments)。保存方案只读取并核对输入，确认启动才真实提交。历史详情使用 `?experiment=编号#experiments`。运行 `npm run test:settings` 时用隔离的浏览器响应验证复核、停止、刷新和复制。

## 复验

```sh
npm test
npm run build
npm run test:e2e
```

`npm run test:e2e` 只执行 `monitor.spec.ts`。要运行全部常规浏览器用例，请先按[后端构建说明](../server/README.md#构建和运行)准备 JAR，然后回到 `web` 目录执行 `npx playwright test --workers=3`。运行常规回归时不要设置 `YARNPILOT_LAB` 等真实环境变量，缺少前置条件的测试会跳过。

单元测试使用 Node.js 内置测试运行器。先构建再运行浏览器测试。Playwright 仅在测试进程中拦截接口，测试数据位于 [tests/monitor-fixture.ts](tests/monitor-fixture.ts)，不进入产品构建。覆盖未配置连接、旧书签、错误来源、只读状态、文件上传和生成、筛选、趋势读数、连续导航、主题切换和 WebGL 2 回退。可用 `BROWSER_CHANNEL` 指定已安装的 Playwright 浏览器通道。

构建服务后用 `npm run test:settings` 验证本机服务与页面。将环境变量 `YARNPILOT_BASE_JAR` 指向另行保留的 v0.1.0 JAR 时，额外运行升级、回退、再次升级的联调用例。该用例使用独立临时数据目录和本机模拟 ResourceManager。

真实浏览器验收需先启用隔离环境中的作业客户端。可从空的 HDFS 工作区开始，测试会先上传首份输入，再检查目录。在 PowerShell 中设置 `$env:YARNPILOT_LAB="http://127.0.0.1:8080"` 后执行 `npm run test:live`。该用例会上传一个词频文件并提交一条真实作业，核对下载、ID、输出、日志、CSV 和刷新后恢复。未指定实验服务时该用例跳过。


## 实验验证

验收用例 `npx playwright test concurrency.spec.ts --workers=1` 会真实提交，限独立本地实验环境。需要 YARNPILOT_LAB、YP_START_PAIR（已核对、未启动的两模板单组实验 ID）、YP_AM_MB（本次三节点场景为 768 或 1536）。前置条件见[验收](../plans/v0.5.1/ACCEPTANCE.md)。请勿对共享工作区设置该变量。

实验起点和运行检查均来自服务端。真实浏览器回归需设置 `YARNPILOT_LAB` 为隔离实例本机地址，`YARNPILOT_ENV_ACCEPTED` 为默认采样的三组可比较实验 ID，`YARNPILOT_ENV_OBSERVED` 为单组外部提交干扰实验 ID。临界值用例再设置 `YARNPILOT_ENV_NEAR_MISS` 为该三组实验下复测降幅略低于 5% 的优化 ID。运行 `npx playwright test environment.spec.ts --workers=1`，仅读取记录并检查 HTML、CSV、JSON 下载。

## 动画性能复测

在 web 目录执行 `npm run build` 后运行 `node tests/animation-bench.mjs`。对比两个独立构建时运行 `node tests/animation-bench.mjs path/to/baseline.html dist/index.html`，传入两份完整的单文件构建。默认在同一个 Chrome 进程里交替顺序跑三轮，每次由测试进程拦截概览接口并返回固定快照，不提交作业。可用环境变量 `ROUNDS` 设置正整数轮数。测试需要 WebGL 2。测量期间避免同时跑其他浏览器测试。

每轮执行悬停、拖动、滚动各 60 步，开合一次玻璃面板，明暗主题往返一次，并切换 6 次模块。最后一次操作后继续计量 450 毫秒，覆盖松手、回弹和滚动停止后的重采样。进入滚动场景前另留 800 毫秒隔开上次操作。默认不限制 CPU，设置 `CPU_RATE=4` 可用 Chrome 模拟 4 倍 CPU 降速，无法代替真机。

| 读数 | 含义 |
| --- | --- |
| `fps`、`p95`、`slow` | 操作期间按 requestAnimationFrame 回调间隔估算的帧率、间隔第 95 百分位（毫秒）、超过 24 毫秒的间隔数。受刷新率限制。 |
| `layout`、`cpu`、`draws` | 操作期间 Chrome 布局次数、主线程任务累计毫秒数、WebGL 2 的 drawArrays 调用次数。含潮汐离屏绘制。 |
| `totalCpu`、`script`、`rafMs` | 含收尾的主线程任务时间、Chrome 脚本时间、应用动画帧回调的累计墙钟时间，单位均为毫秒。计时范围存在重叠，不能相加。回调计时排除测试驱动自身，包含回调触发的同步布局和绘制等待。 |
| `totalDraws`、`mpx` | 含收尾的 WebGL 2 绘制次数，以及从 WebGL 画布复制到 2D 画布的源像素量（百万像素）。两者都不能用来推算 GPU 时间、合成开销或帧率倍数。 |
| `trackingP95`、`trackingMax` | 顶栏透镜中心与指针的水平距离，单位为 CSS 像素。另跑 60 步往返，在下一次帧回调时读取透镜中线的非透明区域，避免读像素干扰性能计时。包含触发拖动前的移动阈值。 |
| `ack`、`content` | 点击至导航状态写入 DOM 的耗时，以及新内容挂载后首个渲染机会的耗时。后者在下一帧回调中投递计时任务，两者均以毫秒计，不含完整动画或显示器出光延迟。 |

同一机器、相同窗口下比较各项中位数。记录见[潮汐动画验收](../plans/v0.4/ACCEPTANCE.md)。
