import { chooseOption } from "./choose";
import { test, expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import { entry, reading, serveMonitor } from "./monitor-fixture";

test.beforeEach(async ({ page }) => {
  await serveMonitor(page, resolve("dist/index.html"));
  await page.goto(entry);
  await expect(page.locator(".metrics")).toBeVisible();
});

test.describe("低像素比", () => {
  test.use({ deviceScaleFactor: 0.67 });
  test("切换分段时玻璃仅停在选中项，旧位置无残影", async ({ page }) => {
    await page.goto(entry + "#nodes");
    const track = page.locator(".segments.sub-pages");
    const alpha = () =>
      track.evaluate((el) => {
        const canvas = el.querySelector<HTMLCanvasElement>("canvas.lens")!;
        const { width, height } = canvas;
        const pixels = canvas
          .getContext("2d")!
          .getImageData(0, 0, width, height).data;
        const scale = width / el.clientWidth;
        return [...el.querySelectorAll("button")].map((b) => {
          let opaque = 0;
          for (
            let x = Math.round((b.offsetLeft + 6) * scale);
            x < Math.round((b.offsetLeft + b.offsetWidth - 6) * scale);
            x++
          ) {
            for (let y = 0; y < height; y++)
              if (pixels[(y * width + x) * 4 + 3] > 15) opaque++;
          }
          return opaque > 0;
        });
      });
    await expect(track.locator("canvas.lens")).toHaveCount(1);
    await expect.poll(alpha).toEqual([true, false, false]);
    for (const index of [1, 2, 0, 2]) {
      await track.locator("button").nth(index).click();
      await expect.poll(alpha).toEqual([0, 1, 2].map((i) => i === index));
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    for (const index of [0, 2, 1, 2, 0])
      await track.locator("button").nth(index).click();
    await expect.poll(alpha).toEqual([true, false, false]);
  });
});

async function chooseWorkspace(page: Page, name: "潮汐" | "山湖") {
  await page.locator("nav").getByRole("button", { name: "设置" }).click();
  const chooser = page.getByRole("group", { name: "主题" });
  await chooser.getByRole("button", { name }).click();
  await page
    .locator("nav")
    .getByRole("button", { name: "概览", exact: true })
    .click();
  await expect(page.locator("h1")).toHaveText("集群概览");
}

test("按队列定位等待应用，保留筛选与连接来源", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const queue = page.locator(".queueList button").first();
  await expect(queue).toContainText("24 / 24 GiB");
  await queue.click();
  await expect(page.locator("dialog")).toContainText("等待应用3");
  await button("查看等待应用").click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("searchbox").fill("sku");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await button("SkuSummary").click();
  await expect(page.locator("dialog")).toContainText("6 GiB");
  await expect(page.locator("dialog")).toContainText("0 GiB · 0 vCore");
  await page.keyboard.press("Escape");
  await expect(button("SkuSummary")).toBeFocused();
  await button("切换外观模式").click();
  await button("English").click();
  await expect(page.getByRole("searchbox")).toHaveValue("sku");
  await button("Clear filters").click();
  await expect(page.locator("tbody tr")).toHaveCount(11);
  await button("Resources").click();
  await button("worker-04").click();
  await expect(page.locator("dialog")).toContainText(
    "Not reported by this cluster",
  );
  await page.keyboard.press("Escape");
  await button("Queues").click();
  await expect(page.locator(".monitor-readout .signal")).toHaveText(
    "Monitoring live",
  );
  await expect(page.locator("tbody tr")).toHaveCount(3);
});
test("拒绝错误来源，不能把非实时响应当成集群读数", async ({ page }) => {
  await page.route("**/clusters/test/overview", (route) =>
    route.fulfill({ json: { ...reading(), source: "mock" } }),
  );
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("连接已变更");
  await expect(page.locator(".metrics, .queueList, #plot")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText("production");
});

test("启用动效时能拖动导航、切换玻璃预设和关闭面板", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const buttons = page.locator("#workspace nav button");
  await buttons.first().dragTo(buttons.nth(3));
  await expect(page.locator("#workspace h1")).toHaveText("资源监控");
  await expect(page.locator("main")).toHaveCount(1);
  await page.locator("#tune").click();
  await expect(page.locator("#inspector")).not.toHaveAttribute(
    "data-flow",
    "opening",
  );
  await expect(page.locator(".controls input")).toHaveCount(11);
  if (await page.locator(".controls input").first().isEnabled()) {
    await page.getByText("清透", { exact: true }).click();
    await expect(page.getByLabel("磨砂模糊", { exact: true })).toHaveValue("0");
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#inspector")).toBeHidden();
});
test("中英混排的子页透镜双向滑动，减少动态效果时直接就位", async ({ page }) => {
  // Use a local fixture so both live-only tabs are visible without a cluster.
  await page.route("http://yarnpilot.invalid/**", (route) => {
    const req = route.request();
    if (req.resourceType() === "document")
      return route.fulfill({ path: resolve("dist/index.html") });
    if (req.url().endsWith("/settings"))
      return route.fulfill({
        json: {
          connection: {
            id: "test",
            name: "测试集群",
            url: "http://rm.invalid",
          },
          preferences: { language: "zh", theme: "light" },
          check: null,
        },
      });
    if (req.url().endsWith("/work/client"))
      return route.fulfill({
        json: { profile: "test", target: { mode: "local" }, actor: "test" },
      });
    return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
  });
  const tabs = page.locator(".sub-pages");
  async function slide(name: string, animated: boolean) {
    const target = tabs.getByRole("button", { name, exact: true });
    const result = await target.evaluate(async (button) => {
      if (!(button instanceof HTMLButtonElement)) throw Error("Missing tab");
      const track = button.parentElement!;
      const lens = track.querySelector<HTMLCanvasElement>("canvas.lens")!;
      const ctx = lens.getContext("2d")!;
      const width = track.getBoundingClientRect().width;
      // Read the painted outline. A changed aria-pressed alone misses a snap.
      function center() {
        const row = ctx.getImageData(0, lens.height / 2, lens.width, 1).data;
        let first = 3,
          last = row.length - 1;
        while (first < row.length && row[first] < 64) first += 4;
        while (last > 0 && row[last] < 64) last -= 4;
        if (first > last) throw Error("Missing lens");
        return ((first + last) / 8) * (lens.clientWidth / lens.width);
      }
      const start = center();
      const end = button.offsetLeft + button.offsetWidth / 2;
      button.click();
      let between = false;
      const until = performance.now() + 560;
      do {
        await new Promise<number>(requestAnimationFrame);
        const progress = (center() - start) / (end - start);
        if (progress > 0.08 && progress < 0.92) between = true;
      } while (performance.now() < until);
      return {
        between,
        error: Math.abs(center() - end),
        resized: width !== track.getBoundingClientRect().width,
      };
    });
    expect(result.resized).toBe(false);
    expect(result.between).toBe(animated);
    expect(result.error).toBeLessThan(2);
    await expect(target).toHaveAttribute("aria-pressed", "true");
  }
  for (const [route, from, to] of [
    ["experiments", "性能实验", "YARN 应用"],
    ["queues", "队列监控", "HBase 指标"],
  ]) {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("http://yarnpilot.invalid/?source=live#" + route);
    await expect(tabs.getByRole("button", { name: to })).toBeVisible();
    await expect(tabs.locator("canvas.lens")).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<number>(requestAnimationFrame);
      await new Promise<number>(requestAnimationFrame);
    });
    await slide(to, true);
    await slide(from, true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await slide(to, false);
  }
});

test("窄屏和桌面双语布局", async ({ page }) => {
  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const lang of ["zh-CN", "en"]) {
      if ((await page.locator("html").getAttribute("lang")) !== lang)
        await page.locator(".appearance button").last().click();
      for (let i = 0; i < 5; i++) {
        await page.locator("nav button").nth(i).click();
        expect(
          await page.evaluate(() => document.body.scrollWidth <= innerWidth),
          width + " " + lang + " " + i,
        ).toBeTruthy();
        {
          await expect(page.locator(".source-details summary")).toHaveText(
            "测试集群",
          );
          const monitor = page.locator(".monitor-readout .signal");
          if (i === 0 || i === 3)
            await expect(monitor).toHaveText(
              lang === "en" ? "Monitoring live" : "监控正常",
            );
          else await expect(monitor).toHaveCount(0);
        }
      }
    }
  }
});

test("加载、空闲、状态与队列组合筛选及返回", async ({ page }) => {
  let release!: () => void;
  const paused = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "**/clusters/test/overview",
    async (route) => {
      await paused;
      await route.fulfill({ json: reading(true) });
    },
    { times: 1 },
  );
  await page.reload();
  await expect(page.locator(".skeleton")).toBeVisible();
  await expect(page.locator(".metrics")).toHaveCount(0);
  release();
  await expect(page.locator(".metricValue strong")).toHaveText([
    "4",
    "0",
    "0",
    "0",
  ]);
  await page.reload();
  await page.locator(".metric").nth(1).locator("button").click();
  await expect(page.locator("main tbody tr")).toHaveCount(6);
  const state = page.locator(".filters .glass-select").last();
  const queue = page.locator(".filters .glass-select").first();
  await expect(state).toHaveAttribute("value", "RUNNING");
  await chooseOption(queue, "default");
  await expect(page.locator("main tbody")).toHaveCount(0);
  await chooseOption(state, "FAILED");
  await page.locator("main tbody .app").click();
  await expect(page.locator("dialog")).toContainText("失败");
  await expect(page.locator("dialog")).not.toContainText("输入路径不存在");
  await page.locator("dialog button").first().click();
  await chooseOption(state, "SUCCEEDED");
  await chooseOption(queue, "production");
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("集群概览");
  await page.goForward();
  await expect(page.locator("h1")).toHaveText("作业中心");
});

test("三个时间窗口只显示已采集的读数，键盘和数据表一致", async ({ page }) => {
  await page.clock.install();
  const first = reading();
  const start = Date.parse(first.sampledAt);
  let step = 0;
  await page.route("**/clusters/test/overview", (route) =>
    route.fulfill({
      json: {
        ...first,
        sampledAt: new Date(start + step++ * 5000).toISOString(),
      },
    }),
  );
  await page.reload();
  const plot = page.locator("#plot");
  await expect(plot).toHaveAttribute("aria-valuemax", "0");
  await page.clock.fastForward(5000);
  await expect(plot).toHaveAttribute("aria-valuemax", "1");
  for (const minutes of [5, 15, 30]) {
    await page
      .getByRole("button", { name: minutes + "m", exact: true })
      .click();
    await plot.focus();
    await plot.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuenow", "1");
    await plot.press("ArrowLeft");
    await expect(plot).toHaveAttribute("aria-valuenow", "0");
    const readout = await plot.getAttribute("aria-valuetext");
    await plot.press("Escape");
    await page.locator(".legend button").click();
    const rows = page.locator("dialog tbody tr");
    await expect(rows).toHaveCount(2);
    for (const value of await rows.first().locator("td").allTextContents())
      expect(readout).toContain(value);
    await page.keyboard.press("Escape");
  }
});

test("启用动效时启动、悬停、点按、切页和切换外观均无水波", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Record even short-lived page masks before Playwright waits for stable UI.
  await page.addInitScript(() => {
    new MutationObserver((changes) => {
      for (const { target } of changes) {
        if (
          target instanceof HTMLElement &&
          target.matches("#workspace, main") &&
          target.style.maskImage.includes("radial-gradient")
        )
          document.documentElement.dataset.sawRipple = "true";
      }
    }).observe(document, { subtree: true, attributeFilter: ["style"] });
  });
  await page.reload();
  const heading = page.locator("h1");
  await expect(heading).toHaveText("集群概览");
  await page.locator("main section[data-glass]").first().hover();
  await heading.click();
  for (const pointerType of ["touch", "pen"]) {
    await heading.dispatchEvent("pointerdown", {
      pointerType,
      isPrimary: true,
    });
    await heading.dispatchEvent("pointerup", { pointerType, isPrimary: true });
  }
  const header = page.locator("header");
  await header.getByRole("button", { name: "设置", exact: true }).click();
  await expect(heading).toHaveText("设置");
  await header.getByRole("button", { name: "切换外观模式" }).click();
  await expect(page.locator("body")).toHaveClass(/night/);
  await header.getByRole("button", { name: "English" }).click();
  await expect(heading).toHaveText("Settings");
  await expect(page.locator("html")).not.toHaveAttribute("data-saw-ripple");
  expect(
    await page.evaluate(() => "flow" in Reflect.get(window, "optics")),
  ).toBe(false);
});

test("山湖导航高光只更新局部，明暗切换不逐帧重绘 WebGL", async ({ page }) => {
  await chooseWorkspace(page, "山湖");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.locator("nav .lens").waitFor();
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.evaluate(async () => {
    const gl = document
      .querySelector<HTMLCanvasElement>("#scene")!
      .getContext("webgl2")!;
    await document.fonts.ready;
    const frame = () => new Promise(requestAnimationFrame);
    await frame();
    await frame();
    await frame();
    const draw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      window.performance.mark("scene-draw");
      return draw.apply(this, args);
    };
  });
  const calls = () =>
    page.evaluate(() => performance.getEntriesByName("scene-draw").length);
  const nav = page.locator("nav");
  const box = (await nav.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 15);
  await page.mouse.move(box.x + box.width - 15, box.y + 15, { steps: 16 });
  await expect(nav.locator(".lens-light")).toBeVisible();
  expect(await calls()).toBe(0);
  const layers = await page.locator("#workspace [data-glass]").count();
  await page.getByRole("button", { name: "切换外观模式" }).click();
  await expect(page.locator("body")).toHaveClass(/night/);
  await expect.poll(calls).toBeGreaterThan(0);
  await expect(page.locator(".scene-fade")).toHaveCount(0);
  expect(await calls()).toBeLessThanOrEqual(3 * (layers + 1));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await nav.hover();
  await expect(nav.locator(".lens-light")).toHaveCount(0);
});

test("反复进出调节面板只保留一个透镜，方向键只移动一次", async ({ page }) => {
  const panel = page.locator("#inspector");
  const controls = panel.locator(".presets button");
  for (const name of ["作业中心", "数据管理", "概览"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.locator("#tune").click();
    await expect(panel.locator(".presets .lens")).toHaveCount(1);
    if (await controls.first().isEnabled()) {
      await controls.first().press("ArrowRight");
      await expect(controls.nth(1)).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  }
});

test("玻璃四套预设、全部参数、刷新保留与默认值", async ({ page }) => {
  const panel = page.locator("#inspector");
  await page.locator("#tune").click();
  const inputs = panel.locator("input");
  await expect(inputs).toHaveCount(11);
  await expect(panel.locator("small")).toHaveText(/WebGL 2/);
  test.skip(await inputs.first().isDisabled(), "当前浏览器未启用 WebGL 2");
  const presets = panel.locator(".presets button");
  for (const i of [1, 2, 3, 0]) {
    await presets.nth(i).click();
    await expect(presets.nth(i)).toHaveAttribute("aria-pressed", "true");
  }
  const values = () =>
    inputs.evaluateAll((fields) =>
      fields.map((el) => {
        const input = el as HTMLInputElement;
        return input.type === "checkbox" ? input.checked : input.value;
      }),
    );
  const original = await values();
  for (let i = 0; i < 11; i++) {
    const input = inputs.nth(i);
    await input.press(
      (await input.getAttribute("type")) === "checkbox" ? "Space" : "End",
    );
  }
  const adjusted = await values();
  adjusted.forEach((value, i) => expect(value).not.toBe(original[i]));
  await page.reload();
  await page.locator("#tune").click();
  await expect(inputs.first()).toBeEnabled();
  expect(await values()).toEqual(adjusted);
  await panel.getByRole("button", { name: "恢复默认" }).click();
  expect(await values()).toEqual(original);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("禁用 WebGL 2 后控件禁用且监控仍可操作", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = HTMLCanvasElement.prototype;
    const original = proto.getContext;
    Object.defineProperty(proto, "getContext", {
      value: function (type: string, ...args: unknown[]) {
        return type === "webgl2"
          ? null
          : Reflect.apply(original, this, [type, ...args]);
      },
    });
  });
  await page.reload();
  await page.locator("#tune").click();
  await expect(page.locator("#inspector small")).toContainText("磨砂回退");
  await expect(page.locator("#inspector input:disabled")).toHaveCount(11);
  await expect(page.locator(".presets button:disabled")).toHaveCount(4);
  await page.keyboard.press("Escape");
  const tabs = page.locator("nav button");
  const target = (await tabs.last().boundingBox())!;
  await tabs.first().hover();
  await page.mouse.down();
  await page.mouse.move(target.x + 15, target.y + 15, { steps: 5 });
  await page.mouse.move(target.x + 15, target.y + target.height + 65);
  await page.mouse.up();
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");
  await expect(page.locator("nav")).not.toHaveClass(/dragging/);
  await expect(page.locator(".capacity")).toContainText("28 / 40");
});

test("无后端的 Vite 预览只提示启动本机服务，不发配置或采集请求", async ({
  page,
}) => {
  const { preview } = await import("vite");
  const saved = process.env.YARNPILOT_API;
  delete process.env.YARNPILOT_API;
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/")) calls.push(r.url());
  });
  try {
    const server = await preview({
      preview: { host: "127.0.0.1", port: 0, open: false },
    });
    try {
      const addr = server.httpServer.address();
      if (!addr || typeof addr === "string")
        throw Error("Test listener unavailable");
      for (const route of ["/#settings", "/index.html?source=live#settings"]) {
        await page.goto("http://127.0.0.1:" + addr.port + route);
        await expect(page.locator(".connection .badge")).toHaveText(
          "本机服务不可用",
        );
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator(".cluster")).toHaveCount(0);
      }
      expect(calls).toEqual([]);
    } finally {
      await server.close();
    }
  } finally {
    if (saved !== undefined) process.env.YARNPILOT_API = saved;
  }
});

test("连续切换导航只保留最后一次选择，重复点击主导航保留子页", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("作业中心").click();
  await button("运行记录").click();
  await expect(page).toHaveURL(/#runs$/);
  await button("作业中心").click();
  await expect(button("运行记录")).toHaveAttribute("aria-pressed", "true");
  await page.locator("nav button").evaluateAll((tabs) => {
    for (const i of [2, 3, 4]) (tabs[i] as HTMLElement).click();
  });
  await expect(page.locator("h1")).toHaveText("设置");
  await page.locator("#tune").click();
  await expect(page.locator("#inspector")).toBeVisible();
  await page.locator("h1").click();
  await expect(page.locator("#inspector")).toBeHidden();
});

test("没有保存连接时，旧入口和全部业务页面只引导配置连接", async ({ page }) => {
  const requested: string[] = [];
  await page.route("**/api/v1/**", (route) => {
    requested.push(new URL(route.request().url()).pathname);
    return route.fulfill({
      json: {
        connection: null,
        preferences: { language: "zh", theme: "light" },
        check: null,
      },
    });
  });
  for (const query of ["", "?source=mock", "?source=live"]) {
    await page.goto(entry + "index.html" + query + "#overview");
    await expect(page).toHaveURL(entry + "index.html#overview");
    await expect(page.locator(".cluster")).toContainText("未连接集群");
    for (const hash of [
      "overview",
      "data",
      "runs",
      "jobs",
      "experiments",
      "nodes",
      "queues",
      "metrics",
      "applications",
    ]) {
      await page.goto(entry + "index.html#" + hash);
      await expect(page.locator(".connection-start")).toBeVisible();
      await expect(page.locator("main")).not.toContainText(
        /模拟|演练|样例|lab-hadoop|实时数据/,
      );
      await expect(
        page.locator(".metrics, #plot, .studio-list, table"),
      ).toHaveCount(0);
    }
    await page.getByRole("button", { name: "配置连接" }).click();
    await expect(page.locator("input[name=name]")).toBeEnabled();
    await expect(page.locator("main")).not.toContainText(
      /模拟|演练|样例|切换到|数据来源/,
    );
    await expect(page.locator("a[href*='source=']")).toHaveCount(0);
  }
  expect(new Set(requested)).toEqual(new Set(["/api/v1/settings"]));
});

test("数据页默认只上传本地文件，展开实验输入后须主动提交才写入", async ({
  page,
}) => {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  await page.route(/\/api\/v1\/work\/files/, (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: [] });
    const url=new URL(req.url());
    posts.push({path:url.pathname,body:url.pathname.endsWith("/upload")?
      {...Object.fromEntries(url.searchParams),content:req.postDataBuffer()?.toString("utf8")}:req.postDataJSON()});
    return route.fulfill({ status: 409, json: { code: "SOURCE_CHANGED" } });
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(entry + "?source=mock#data");
  await expect(page).toHaveURL(entry + "#data");
  await page.getByRole("button",{name:"上传文件",exact:true}).click();
  const upload = page.getByRole("button", { name: "上传至 HDFS" });
  await expect(upload).toBeDisabled();
  await expect(page.locator("main")).not.toContainText(/样例|演练/);
  const generate = page.getByRole("button", { name: "生成并写入 HDFS" });
  await expect(generate).toBeHidden();
  await page.getByText("生成实验输入", { exact: true }).click();
  await expect(generate).toBeVisible();
  await chooseOption(page.getByLabel("生成格式"), "search");
  await page.getByLabel("生成行数").fill("0");
  await generate.click();
  expect(posts).toEqual([]);
  await page.getByLabel("生成行数").fill("5");
  await page.getByLabel("随机种子").fill("12");
  await generate.click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({
    path: "/api/v1/work/files/generate-as",
    body: { kind: "search", rows: 5, seed: 12 },
  });
  await page.getByText("生成实验输入", { exact: true }).click();
  const file = page.locator("input[type=file]");
  await file.setInputFiles({
    name: "empty.txt",
    mimeType: "text/plain",
    buffer: Buffer.alloc(0),
  });
  await expect(upload).toBeDisabled();
  const input = Buffer.from("hello yarn\n");
  await file.setInputFiles({
    name: "input.txt",
    mimeType: "text/plain",
    buffer: input,
  });
  await upload.click();
  await expect.poll(() => posts.length).toBe(2);
  expect(posts[1]).toEqual({
    path: "/api/v1/work/files/upload",
    body: {
      kind: "words",
      name: "input.txt",
      content: input.toString("utf8"),
    },
  });
});

test("旧监控深链接与资源页面导航", async ({ page }) => {
  for (const [hash, tab] of [
    ["applications", "YARN 应用"],
    ["nodes", "节点监控"],
    ["queues", "队列监控"],
  ]) {
    await page.goto(entry + "#" + hash);
    await expect(page.locator(".sub-pages [aria-pressed=true]")).toHaveText(
      tab,
    );
    await expect(page.locator("main tbody tr").first()).toBeVisible();
  }
  await page.goBack();
  await expect(page.locator("main")).toContainText("worker-04");
  await page.getByRole("button", { name: "队列监控", exact: true }).click();
  await expect(page.locator("main tbody tr")).toHaveCount(3);
});

test("山湖异步预览独立伸缩时玻璃底板跟随面板", async ({ page }) => {
  await chooseWorkspace(page, "山湖");
  await page.getByRole("button", { name: "数据管理", exact: true }).click();
  const panels=page.locator(".file-hub[data-glass]");
  await expect(panels).toHaveCount(1);
  test.skip(
    !(await page
      .locator("html")
      .evaluate((el) => el.classList.contains("gpu"))),
    "当前浏览器未启用 WebGL 2",
  );
  // Keep the workspace fixed while the unified file panel resizes.
  await page.locator("#workspace").evaluate(el=>{el.style.minHeight="1200px"});
  const preview = panels.last();
  await preview.evaluate((el) => {
    el.style.cssText = "height:110px;overflow:hidden";
    window.dispatchEvent(new Event("resize"));
  });
  const waitForPaint = () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
        ),
    );
  await waitForPaint();
  const workspace = page.locator("#workspace");
  const size = await workspace.boundingBox();
  await page.evaluate(() => {
    const gl = document
      .querySelector<HTMLCanvasElement>("#scene")!
      .getContext("webgl2")!;
    const draw = gl.uniform4f;
    gl.uniform4f = function (location, x, y, width, height) {
      draw.call(this, location, x, y, width, height);
      const rect = document
        .querySelector(".file-hub[data-glass]")!
        .getBoundingClientRect();
      if (
        rect.x === x &&
        rect.y === y &&
        rect.width === width &&
        rect.height === height
      )
        document.documentElement.dataset.paintedHeight = String(height);
    };
  });
  for (const height of [375, 150]) {
    await preview.evaluate((el, px) => (el.style.height = px + "px"), height);
    await expect(page.locator("html")).toHaveAttribute(
      "data-painted-height",
      String(height),
      { timeout: 2200 },
    );
    expect(await workspace.boundingBox()).toEqual(size);
  }
});

test("缩窄窗口时，屏幕下方的玻璃画布不会撑宽顶栏或页面", async ({ page }) => {
  await page.setViewportSize({ width: 920, height: 815 });
  const panel = page.locator(".panel.allocation");
  await panel.scrollIntoViewIfNeeded();
  if (await page.locator("html.gpu").count()) {
    await expect(panel.locator(".tide-skin[data-glass-ready]")).toHaveCount(1);
    await expect
      .poll(async () => (await panel.locator("canvas").boundingBox())!.width)
      .toBeGreaterThan(800);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await expect(panel).not.toBeInViewport();
  await page.setViewportSize({ width: 768, height: 815 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(768);
  await panel.scrollIntoViewIfNeeded();
  await expect(page.locator("nav")).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    768,
  );
});

test("潮汐顶栏滚动时保持可见，读数和搜索入口与应用页相连", async ({ page }) => {
  const nav = page.locator("nav");
  await expect(page.locator("body")).toHaveClass(/tide/);
  // YARN provides no denominator for the running count.
  await expect(page.locator(".tide-meter")).toHaveCount(3);
  await expect(
    page.locator(".metric").nth(1).locator(".tide-meter"),
  ).toHaveCount(0);
  await expect(page.locator(".queue-track")).toHaveCount(3);
  await expect(page.locator(".metricValue strong")).toHaveText([
    "4",
    "6",
    "10",
    "28",
  ]);
  const box = (await nav.boundingBox())!;
  const logo = (await page.locator("header .brand").boundingBox())!;
  const tools = (await page.locator("header .actions").boundingBox())!;
  expect(box.y).toBeLessThan(40);
  expect(box.x).toBeGreaterThan(logo.x + logo.width);
  expect(box.x + box.width).toBeLessThan(tools.x);
  expect(box.y + box.height).toBeLessThan(
    (await page.locator("h1").boundingBox())!.y,
  );
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(50);
  const pinned = (await nav.boundingBox())!;
  expect(pinned.y).toBeGreaterThanOrEqual(0);
  expect(pinned.y).toBeLessThanOrEqual(box.y);
  const below = (await page.locator(".listing").boundingBox())!;
  expect(below.y).toBeGreaterThan(pinned.y + pinned.height);
  expect(below.y + below.height).toBeLessThanOrEqual(
    page.viewportSize()!.height,
  );
  await expect(page.locator("main tbody tr").last()).toBeInViewport();
  await page.getByRole("button", { name: "搜索 YARN 应用" }).click();
  const input = page.locator(".find input");
  await expect(input).toBeFocused();
  await input.fill("SalesByCategory");
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await expect(page.locator("main tbody")).toContainText("SalesByCategory");
  await expect(page.locator(".monitor-readout .signal")).toHaveText("监控正常");
});

test("潮汐透镜在标签下方移动，停止后恢复选中态，减少动态效果时不位移", async ({
  page,
}) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nav = page.locator("nav");
  await expect(nav.locator(".tide-skin[data-glass-ready]")).toHaveCount(1);
  await expect(
    page.locator(".metrics .tide-skin[data-glass-ready]"),
  ).toHaveCount(4);
  await expect(page.locator("#scene")).toBeHidden();
  const first = nav.locator("button").first();
  await first.hover();
  await page.mouse.down();
  try {
    await expect(nav).toHaveAttribute("data-glass-moving", "");
    const lens = nav.locator(":scope > canvas");
    await expect(lens).toBeVisible();
    const layer = (el: Element) => Number(getComputedStyle(el).zIndex);
    expect(await lens.evaluate(layer)).toBeLessThan(
      await first.evaluate(layer),
    );
  } finally {
    await page.mouse.up();
  }
  await expect(nav).not.toHaveAttribute("data-glass-moving");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(nav.locator("button").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(nav.locator('[aria-current="page"]')).toHaveText("作业中心");
  await expect(nav).not.toHaveAttribute("data-glass-moving");
});
test("导航拖出、失焦和取消均复位，松手只切换一次并同步焦点", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nav = page.locator("nav");
  const home = nav.locator("button").first();
  const settings = nav.locator("button").last();
  const box = (await settings.boundingBox())!;
  const length = await page.evaluate(() => history.length);
  for (const action of ["outside", "blur", "cancel", "drop"]) {
    await home.hover();
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
        steps: 6,
      });
      await expect(home).toHaveAttribute("aria-current", "page");
      if (action === "cancel")
        await nav.dispatchEvent("pointercancel", {
          pointerId: 1,
          pointerType: "mouse",
        });
      if (action === "blur")
        await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      if (action === "outside")
        await page.mouse.move(box.x + box.width / 2, box.y + box.height + 90);
    } finally {
      await page.mouse.up();
    }
    await expect(nav).not.toHaveAttribute("data-glass-moving");
    const selected = action === "drop" ? settings : home;
    await expect(selected).toHaveAttribute("aria-current", "page");
    await expect(selected).toBeFocused();
    expect(await page.evaluate(() => history.length)).toBe(
      length + (action === "drop" ? 1 : 0),
    );
  }
  await expect(page.getByRole("group", { name: "主题" })).toBeVisible();
  await page.goBack();
  await expect(home).toHaveAttribute("aria-current", "page");
});

test("快速点按后改变窗口宽度，顶栏不溢出且下一次按压仍对齐", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nav = page.locator("nav");
  const tabs = nav.locator("button");
  for (const i of [4, 1, 2, 0, 4]) await tabs.nth(i).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  await expect(nav).not.toHaveAttribute("data-glass-moving");
  await expect(page.locator("h1")).toHaveText("设置");
  if (await page.locator("nav[data-travel]").count()) {
    await tabs.last().hover();
    await page.mouse.down();
    try {
      await expect(nav).toHaveAttribute("data-glass-moving", "");
      // The nontransparent part of the lens should cover the current button
      // even after switching to the two-row header mid-transition.
      await expect
        .poll(() =>
          nav.evaluate((el) => {
            const canvas =
              el.querySelector<HTMLCanvasElement>(":scope > canvas")!;
            const bounds = canvas.getBoundingClientRect();
            const tab = el
              .querySelector('[aria-current="page"]')!
              .getBoundingClientRect();
            const ctx = canvas.getContext("2d")!;
            const x =
              ((tab.x + tab.width / 2 - bounds.x) * canvas.width) /
              bounds.width;
            const y =
              ((tab.y + tab.height / 2 - bounds.y) * canvas.height) /
              bounds.height;
            return ctx.getImageData(x, y, 1, 1).data[3];
          }),
        )
        .toBeGreaterThan(0);
    } finally {
      await page.mouse.up();
    }
  }
  await page
    .getByRole("button", { name: "English", exact: true })
    .first()
    .click();
  await expect(tabs.last()).toHaveText("Settings");
  for (const width of [320, 390, 585, 586, 768, 921, 980, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() =>
        nav.evaluate((el) => {
          const track = el.getBoundingClientRect();
          return (
            document.documentElement.scrollWidth <= innerWidth &&
            [...el.querySelectorAll("button")].every((button) => {
              const b = button.getBoundingClientRect();
              const text = button.lastElementChild!.getBoundingClientRect();
              return (
                b.left >= track.left &&
                b.right <= track.right &&
                text.left >= b.left &&
                text.right <= b.right
              );
            })
          );
        }),
      )
      .toBe(true);
  }
});

test("触屏横划选择新模块，纵向滑动不误切", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const tabs = page.locator("nav button");
  await page.evaluate(() => document.fonts.ready);
  await tabs.first().scrollIntoViewIfNeeded();
  const start = (await tabs.first().boundingBox())!;
  const length = await page.evaluate(() => history.length);
  const touch = async (
    type: "touchStart" | "touchMove" | "touchEnd",
    x = 0,
    y = 0,
  ) =>
    client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  const x = start.x + start.width / 2,
    y = start.y + start.height / 2;
  await touch("touchStart", x, y);
  await touch("touchMove", x + 1, y - 45);
  await touch("touchEnd");
  await expect(tabs.first()).toHaveAttribute("aria-current", "page");
  // The next gesture starts after the compositor has finished the vertical pan.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        scrollTo({ top: 0, behavior: "instant" });
        for (let frame = 0; frame < 3; frame++)
          await new Promise(requestAnimationFrame);
        return scrollY;
      }),
    )
    .toBe(0);
  const from = (await tabs.first().boundingBox())!;
  const end = (await tabs.last().boundingBox())!;
  const left = from.x + from.width / 2;
  const right = end.x + end.width / 2;
  await touch("touchStart", left, from.y + from.height / 2);
  for (let i = 1; i <= 6; i++)
    await touch(
      "touchMove",
      left + ((right - left) * i) / 6,
      from.y + from.height / 2,
    );
  await touch("touchEnd");
  await expect(tabs.last()).toHaveAttribute("aria-current", "page");
  await expect(page.locator("h1")).toHaveText("设置");
  expect(await page.evaluate(() => history.length)).toBe(length + 1);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const pinned = (await page.locator("nav").boundingBox())!;
  expect(pinned.y).toBeGreaterThanOrEqual(0);
  expect(pinned.y).toBeLessThan(24);
  await expect(page.locator(".preferences")).toBeInViewport();
});

test("潮汐运行中失去 WebGL 上下文时面板和顶栏一起回退", async ({ page }) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.addInitScript(() => {
    const proto = WebGL2RenderingContext.prototype;
    const draw = proto.drawArrays;
    proto.drawArrays = function (...args) {
      proto.drawArrays = draw;
      const ext = this.getExtension("WEBGL_lose_context");
      if (ext)
        window.addEventListener("lose-context", () => ext.loseContext(), {
          once: true,
        });
      return draw.apply(this, args);
    };
  });
  await page.reload();
  await expect(page.locator("nav .tide-skin[data-glass-ready]")).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("lose-context")));
  await expect(page.locator("nav[data-travel]")).toHaveCount(0);
  await expect(page.locator(".tide-skin canvas")).toHaveCount(0);
  await page.locator("#tune").click();
  await expect(page.locator("#inspector small")).toContainText("磨砂回退");
  await expect(page.locator("#inspector input:disabled")).toHaveCount(11);
  await page.keyboard.press("Escape");
  await page.locator("nav button").last().click();
  await expect(page.locator("h1")).toHaveText("设置");
});

test("单文件启动只显示服务启动说明，不创建读数或发出数据请求", async ({
  page,
}) => {
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) calls.push(req.url());
  });
  await page.goto(pathToFileURL(resolve("dist/index.html")).href);
  await expect(page.locator("main")).toContainText("请先启动 YarnPilot 服务");
  await expect(page.locator("main")).not.toContainText(
    /模拟数据|lab-hadoop|队列积压/,
  );
  await expect(page.locator(".metrics, #plot")).toHaveCount(0);
  expect(calls).toEqual([]);
});

test("主题滑块和壁纸连续过渡，反向点按保留设置布局和输入", async ({ page }) => {
  await page.route("http://yarnpilot.invalid/**", (route) =>
    route.request().resourceType() === "document"
      ? route.fulfill({ path: resolve("dist/index.html") })
      : route.fulfill({
          json: {
            preferences: { language: "zh", theme: "light" },
            connection: null,
            check: null,
          },
        }),
  );
  await page.goto("http://yarnpilot.invalid/?source=mock#settings");
  await page.evaluate(() => document.fonts.ready);
  const field = page.locator('input[name="name"]');
  await field.fill("保留草稿");
  const themes = page.getByRole("group", { name: "主题", exact: true });
  const tide = themes.getByRole("button", { name: "潮汐" });
  const alpine = themes.getByRole("button", { name: "山湖" });
  const layout = () =>
    page
      .locator(".settings-grid > section, .workspace-switch, header nav")
      .evaluateAll((items) =>
        items.map((el) => el.getBoundingClientRect().toJSON()),
      );
  const start = await layout();
  await expect(
    page.locator(".preferences").getByText("外观模式"),
  ).toBeVisible();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await alpine.click();
  const moving = await themes.evaluate(async (el) => {
    const art = document.querySelector("#alpine-world")!;
    const width = el.querySelector("button")!.offsetWidth;
    const frame = () => new Promise(requestAnimationFrame);
    let sliding = false;
    for (let i = 0; i < 100; i++) {
      await frame();
      const thumb = getComputedStyle(el, "::before");
      const x = new DOMMatrixReadOnly(thumb.transform).m41;
      const opacity = Number(getComputedStyle(art).opacity);
      if (x > 0 && x < width - 1) sliding = true;
      if (opacity > 0.3 && opacity < 0.9) {
        // Reverse the in-flight transition before the renderer changes.
        el.querySelector("button")!.click();
        await frame();
        return { sliding, resumed: Number(getComputedStyle(art).opacity) > 0 };
      }
    }
    return { sliding, resumed: false };
  });
  expect(moving).toEqual({ sliding: true, resumed: true });
  await expect(tide).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#alpine-world")).toHaveCSS("opacity", "0");
  expect(await layout()).toEqual(start);
  await alpine.click();
  await expect(page.locator("#alpine-world")).toHaveCSS("opacity", "1");
  await expect(page.locator("body")).not.toHaveClass(/theme-blend/);
  expect(await layout()).toEqual(start);
  await expect(field).toHaveValue("保留草稿");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await tide.click();
  await expect(page.locator("#alpine-world")).toHaveCSS("opacity", "0");
  expect(await themes.evaluate((el) => el.getAnimations().length)).toBe(0);
  expect(await layout()).toEqual(start);
});

test("没有 WebGL 时两套主题仍能切换，减少动态效果会结束正在播放的过渡", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...args: unknown[]
    ) {
      return type === "webgl2"
        ? null
        : Reflect.apply(getContext, this, [type, ...args]);
    } as typeof getContext;
  });
  // Changing only the hash keeps the WebGL context created in beforeEach.
  await page.goto(entry + "?source=mock#settings");
  await expect(page.locator("h1")).toHaveText("设置");
  await expect(page.locator("html.gpu")).toHaveCount(0);
  const world = page.locator("#alpine-world");
  const themes = page.getByRole("group", { name: "主题", exact: true });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await themes.getByRole("button", { name: "山湖" }).click();
  await expect(page.locator("body")).toHaveClass(/theme-blend/);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(world).toHaveCSS("opacity", "1");
  expect(
    await world.evaluate((el) =>
      getComputedStyle(el).backgroundImage.startsWith("url("),
    ),
  ).toBe(true);
  await expect(page.locator("body")).not.toHaveClass(/theme-blend/);
  await themes.getByRole("button", { name: "潮汐" }).click();
  await expect(world).toHaveCSS("opacity", "0");
  await expect(page.locator("#tide-art")).toBeVisible();
  await expect(page.locator("#scene")).toBeHidden();
  await expect(page.getByRole("combobox", { name: "模拟场景" })).toHaveCount(0);
});

test("切换主题保留外观模式与数据来源，刷新保留主题", async ({ page }) => {
  for (const label of ["山湖", "潮汐"] as const) {
    await page.getByRole("button", { name: "切换外观模式" }).click();
    await chooseWorkspace(page, label);
    await expect(page.locator("body")).toHaveClass(/night/);
    await page.reload();
    await expect(page.locator("#tide-art")).toHaveCount(
      label === "潮汐" ? 1 : 0,
    );
    await expect(page.locator(".monitor-readout .signal")).toHaveText(
      "监控正常",
    );
    await expect(page.locator("nav button")).toHaveCount(5);
  }
});

test("顶栏快点、慢点和按住轻微晃动都从原选项滑向新选项", async ({ page }) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nav = page.locator("nav");
  const buttons = nav.locator("button");
  await expect(nav.locator(".tide-skin[data-glass-ready]")).toHaveCount(1);
  // Native clicks on both sides of the old 100 ms timer. element.click()
  // bypasses pointerdown and would never reproduce the missing slide.
  for (const [index, hold, jitter] of [
    [4, 30, 0],
    [0, 180, 0],
    [2, 245, 10],
    [1, 130, 0],
    [3, 0, 0],
  ]) {
    const from = (await nav.locator('[aria-current="page"]').boundingBox())!;
    const dest = (await buttons.nth(index).boundingBox())!;
    const start = from.x + from.width / 2;
    const end = dest.x + dest.width / 2;
    const y = dest.y + dest.height / 2;
    await page.mouse.move(end, y);
    await page.mouse.down();
    try {
      if (jitter) await page.mouse.move(end + jitter, y);
      if (hold) await page.waitForTimeout(hold);
      expect(await nav.getAttribute("data-glass-moving")).toBeNull();
    } finally {
      await page.mouse.up();
    }
    await expect(buttons.nth(index)).toHaveAttribute("aria-current", "page");
    const midway = await nav.evaluate(async (root) => {
      const lens = root.querySelector<HTMLCanvasElement>(":scope > canvas")!;
      const pill = root.querySelector<HTMLElement>("[data-glass-highlight]")!;
      const center = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.x + box.width / 2;
      };
      for (let i = 0; i < 12; i++) {
        await new Promise(requestAnimationFrame);
        const slide = lens.getAnimations()[0];
        if (!slide) continue;
        const effects = [slide, ...pill.getAnimations()];
        for (const anim of effects) {
          anim.pause();
          anim.currentTime = 65;
        }
        const point = {
          x: center(lens),
          pillX: center(pill),
          opacity: Number(getComputedStyle(lens).opacity),
        };
        effects.forEach((a) => a.finish());
        return point;
      }
      throw Error("点击后没有滑行动画");
    });
    const progress = (midway.x - start) / (end - start);
    expect(progress).toBeGreaterThan(0.1);
    expect(progress).toBeLessThan(0.9);
    expect(midway.opacity).toBeGreaterThan(0.5);
    expect(Math.abs(midway.pillX - midway.x)).toBeLessThan(2);
    await expect(nav).not.toHaveAttribute("data-glass-moving");
  }
});

test("潮汐顶栏拖动直接跟手，反向切页从当前透镜位置继续", async ({ page }) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const nav = page.locator("nav");
  await expect(nav.locator(".tide-skin[data-glass-ready]")).toHaveCount(1);
  const buttons = nav.locator("button");
  const first = await buttons.first().boundingBox();
  const last = await buttons.last().boundingBox();
  const lens = nav.locator(":scope > canvas");
  const center = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2;
  };
  const y = first!.y + first!.height / 2;
  await page.mouse.move(first!.x + first!.width / 2, y);
  await page.mouse.down();
  try {
    await expect(nav).toHaveAttribute("data-glass-moving", "");
    for (const i of [3, 1, 2]) {
      const x = await buttons.nth(i).evaluate(center);
      await page.mouse.move(x, y);
      const delta = await lens.evaluate(async (el, goal) => {
        await new Promise(requestAnimationFrame);
        const r = el.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - goal);
      }, x);
      expect(delta).toBeLessThan(2);
    }
  } finally {
    await page.mouse.up();
  }
  await expect(nav).not.toHaveAttribute("data-glass-moving");
  await expect(buttons.nth(2)).toHaveAttribute("aria-current", "page");
  // Pause the compositor partway through a long slide to make the reversal
  // deterministic even on a busy test runner.
  const x0 = await buttons.nth(2).evaluate(center);
  const x1 = last!.x + last!.width / 2;
  const positions = await nav.evaluate(async (root) => {
    const buttons = root.querySelectorAll("button");
    const canvas = root.querySelector<HTMLCanvasElement>(":scope > canvas")!;
    const pause = async (time: number) => {
      for (let i = 0; i < 20; i++) {
        await new Promise(requestAnimationFrame);
        const [flight] = canvas.getAnimations();
        if (!flight) continue;
        flight.pause();
        flight.currentTime = time;
        const box = canvas.getBoundingClientRect();
        return box.left + box.width / 2;
      }
      throw Error("没有启动透镜滑行动画");
    };
    buttons[4].click();
    const halfway = await pause(60);
    buttons[0].click();
    const restart = await pause(0);
    canvas.getAnimations()[0].play();
    return { halfway, restart };
  });
  expect(positions.halfway).toBeGreaterThan(x0 + 2);
  expect(positions.halfway).toBeLessThan(x1 - 2);
  expect(Math.abs(positions.halfway - positions.restart)).toBeLessThan(2);
  await expect(buttons.first()).toHaveAttribute("aria-current", "page");
  await expect(nav).not.toHaveAttribute("data-glass-moving");
  await expect(page.locator("h1")).toHaveText("集群概览");
});

test("概览先于脚本滚动时，卡片内的波纹仍与视口中的壁纸对齐", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 742 });
  await page.evaluate(() =>
    document.querySelector<HTMLImageElement>("#tide-art")!.decode(),
  );
  if (await page.locator("html.gpu").count())
    await expect(page.locator(".chart .tide-skin")).toHaveAttribute(
      "data-glass-ready",
      "",
    );
  // Hold the wallpaper canvas on its first frame, as when the browser scrolls
  // ahead of JS. Compare the actual composited pixels, not the canvas buffer.
  await page.addStyleTag({
    content: `
      .chart > :not(.tide-skin, .tide-frost) { visibility: hidden }
      .tide-light { visibility: hidden }
    `,
  });
  const box = (await page.locator(".pair .chart").boundingBox())!;
  const clip = {
    x: Math.round(box.x + 32),
    y: Math.round(box.y + box.height / 2) - 72,
    width: Math.round(box.width - 64),
    height: 80,
  };
  await page.evaluate(() => {
    window.addEventListener("scroll", (e) => e.stopImmediatePropagation(), {
      capture: true,
    });
  });
  const sample = async (y: number) => {
    await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), y);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(y);
    const pixels = await page.screenshot({ clip, scale: "css" });
    return page.evaluate(
      async ({ url, y }) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        const strip = (top: number) =>
          Array.from(ctx.getImageData(0, top, image.width, 8).data);
        return { viewport: strip(72), card: strip(72 - y) };
      },
      { url: "data:image/png;base64," + pixels.toString("base64"), y },
    );
  };
  const start = (await sample(0)).viewport;
  const difference = (values: number[]) =>
    values.reduce((sum, n, i) => sum + Math.abs(n - start[i]), 0) / start.length;
  for (const y of [16, 48, 72, 32, 0]) {
    const { viewport, card } = await sample(y);
    // Same screen position stays aligned. The same point on the moving
    // card must show a different part of the wave, then return to the start.
    expect(difference(viewport)).toBeLessThan(1.5);
    if (y) expect(difference(card)).toBeGreaterThan(1.5);
    else expect(difference(card)).toBeLessThan(1.5);
  }
});

test("概览小步滚动与反向时，潮汐折射连续更新且同一位置没有残影", async ({
  page,
}) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const art = page.locator(".pair .chart .tide-skin[data-glass-ready]");
  const samples = await art.evaluate(async (host) => {
    const canvas = host.querySelector("canvas")!;
    const ctx = canvas.getContext("2d")!;
    const frame = () => new Promise(requestAnimationFrame);
    const result = [];
    for (const y of [0, 7, 14, 21, 49, 21, 14, 7, 0]) {
      scrollTo({ top: y, behavior: "instant" });
      // Allow the scroll event and the shared renderer to run before sampling.
      await frame();
      await frame();
      const pixels = [];
      for (let i = 1; i < 10; i++)
        pixels.push(
          ...ctx.getImageData((canvas.width * i) / 10, canvas.height / 2, 1, 1)
            .data,
        );
      result.push({ pixels, layers: host.querySelectorAll("canvas").length });
    }
    return result;
  });
  expect(samples.every((s) => s.layers === 1)).toBe(true);
  for (let i = 1; i <= 4; i++)
    expect(samples[i].pixels).not.toEqual(samples[i - 1].pixels);
  expect(samples).toEqual([...samples].reverse());
});

test("潮汐滚动后更新折射，减弱动态效果时立即切换", async ({
  page,
}) => {
  test.skip(!(await page.locator("html.gpu").count()), "需要 WebGL 2");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const art = page.locator(".pair .chart .tide-skin[data-glass-ready]");
  const pixels = () =>
    art
      .locator("canvas")
      .first()
      .evaluate((el: HTMLCanvasElement) => {
        const ctx = el.getContext("2d")!;
        const values: number[] = [];
        for (const f of [0.25, 0.5, 0.75])
          values.push(
            ...ctx.getImageData(el.width * f, el.height * 0.5, 1, 1).data,
          );
        return values;
      });
  const start = await pixels();
  await page.evaluate(() => scrollTo(0, 200));
  await expect.poll(pixels).not.toEqual(start);
  await expect(art.locator("canvas")).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(pixels).toEqual(start);
  await expect(art.locator("canvas")).toHaveCount(1);
  await expect(page.locator("#plot canvas")).toHaveCount(2);
  await page.locator(".chart .segments button").first().click();
  await expect(page.locator("#plot")).toHaveAttribute("aria-valuemax", /^\d+$/);
  await expect
    .poll(() =>
      page
        .locator("#plot")
        .evaluate((el) => el.getAnimations({ subtree: true }).length),
    )
    .toBe(0);
});

test("连接按配置开放能力，在编辑配置中确认后才能停用", async ({ page }) => {
  let removed = 0;
  await page.route("**/api/v1/work/client", (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    expect(route.request().headers()["x-yarnpilot-client"]).toBe(
      "2026-01-01T00:00:00Z",
    );
    removed++;
    return route.fulfill({ json: { enabled: false } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(entry + "index.html#settings");
  await page.locator(".access-hints summary").click();
  await expect(page.locator(".access-hints")).toContainText("VMware");
  await expect(page.locator(".capabilities")).toContainText("未检测到");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByText(/仅监控|监控与作业管理/)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "停用作业客户端" }),
  ).toHaveCount(0);
  await click("编辑配置");
  await click("停用作业客户端");
  await expect(page.locator(".client-confirm")).toContainText(
    "运行记录和实验报告",
  );
  await click("取消");
  expect(removed).toBe(0);
  await click("停用作业客户端");
  await expect(page.locator(".client-confirm")).toContainText("草稿会清空");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "停用作业客户端" }),
  ).toBeFocused();
  expect(removed).toBe(0);
  await click("停用作业客户端");
  await click("确认停用");
  await expect(page.locator(".work-client form")).toHaveCount(0);
  expect(removed).toBe(1);
  await expect(page.locator(".work-client .badge")).toHaveText("未配置");
  await click("配置作业客户端");
  await expect(page.locator(".work-client form")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
