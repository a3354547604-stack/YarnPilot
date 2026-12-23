# Liquid Glass 来源与本地适配

来自 [bilalgursen/liquid-glass 的组件源目录](https://github.com/bilalgursen/liquid-glass/tree/eb79ea775ff7f099145a2731c4468dc756337fbf/src/components/liquid-glass)，取自提交 `eb79ea775ff7f099145a2731c4468dc756337fbf`。版权归 Bilal Abdullah Gürşen 所有。上游 MIT 许可保留在 [LICENSE.txt](LICENSE.txt)，通过设置页的 Liquid Glass 项随应用和单文件预览分发。

仅引入四个源文件。`dom-snapshot.ts` 保留上游实现。升级时需核对以下本地差异。

- `glass-lens.tsx` 让选项定位和按下事件识别 `button[aria-current]`，沿用 YarnPilot 导航按钮的语义。新增可选的 `paintTrack`，将透镜放在图文下方并调整跟手速度。使用指针捕获和松手坐标处理拖动，拦截多余点击。窗口失焦、丢失捕获和尺寸改变时复位。
- `glass-layer.tsx` 与 `engine.ts` 保留边缘折射色散的正负号。调到零时红蓝采样点重合，沿用山湖面板的调节方向。
- 概览卡片的主体由 `Tide.tsx` 和 `tide.css` 中的 `.tide-frost` 直接合成下方壁纸，沿用模糊、饱和度和染色参数。具备 `backdrop-filter` 与 `mask-image` 时，WebGL 画布仅在 9 px 边缘内渐显，避免浏览器已经滚动而脚本尚未重绘时拖动整张背景。顶栏、控件及不支持上述 CSS 的环境保留完整画布。WebGL 失效时仍用原有磨砂回退。
- `glass-layer.tsx` 的可选 `wallpaper` 只用于静止表面，按壁纸实际裁切区域绘制。页面滚动时可见表面通过被动监听唤醒共享渲染器。在渲染帧内比较当前位置和上次绘制位置，只重新采样移动的表面。每个表面复用一张画布，离屏再进入由 `IntersectionObserver` 刷新。
- `engine.ts` 的 `manual` 视图只在明确标记 `dirty` 或 `repaint` 时绘制，弹簧仍能推进。潮汐透镜用 `paintTrack` 缓存手势开始时的局部折射纹理，拖动使用合成变换，松手和切页使用 Web Animations API 播放弹簧轨迹。中途再次操作时读取播放进度并恢复对应的位置和速度。没有传入这些参数的上游组件仍沿用原渲染流程。
- `engine.ts` 提供 `whenGlassProgramReady`。从山湖切入潮汐时，支持 `KHR_parallel_shader_compile` 的浏览器等程序链接完成再读取状态，反向切换时可取消等待并复用同一个程序。
- `engine.ts` 在共享 WebGL 2 上下文丢失时发送 `glass-engine-lost`，让工作台同步切换控件和材料。

顶栏的 `paintTrack` 模式由原生点击确认选择，停留时间不触发上游 `HOLD` 预览。滑行中的下一次按下不会取消未完成的动画。只有确认切换或实际拖动才接管位置。高亮底色与透镜使用同一组轨迹，避免目标按钮先闪亮再滑回。升级时用真实指针按住超过 100 毫秒再松开检查，单独调用 `element.click()` 无法覆盖这个分支。

项目接入代码在 [Tide.tsx](../../Tide.tsx) 和 [main.tsx](../../main.tsx)。概览静态面板关闭邻近元素倒影，保留背景折射。顶栏透镜采样已绘制的导航玻璃，保留上层原生按钮。更新后执行 [浏览器测试](../../../tests/monitor.spec.ts)，核对参数、拖动、主题、减少动态效果和回退。
