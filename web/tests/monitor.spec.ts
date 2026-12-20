import { test, expect, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const entry = pathToFileURL(resolve("dist/index.html")).href;
test.beforeEach(async ({ page }) => {
  await page.goto(entry);
  await expect(page.locator("h1")).toHaveText("集群概览");
});

async function showScenario(page: Page, value: string) {
  await expect(page.getByLabel("模拟场景")).toHaveCount(0);
  await page.locator("nav").getByRole("button", { name: "设置" }).click();
  await page.locator(".data-source").getByLabel("模拟场景").selectOption(value);
  await page.getByRole("button", { name: "前往概览" }).click();
}

test("按队列定位等待应用，保留筛选与模拟来源", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await showScenario(page, "pressure");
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
  await button("切换主题").click();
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
  await expect(page.locator(".cluster")).toContainText("Mock data");
  await expect(page.locator("tbody tr")).toHaveCount(3);
});
test("模拟过期与离线、恢复、空闲，键盘和数据表核对", async ({ page }) => {
  await showScenario(page, "pressure");
  const stamp = await page.locator(".timestamp").innerText();
  await showScenario(page, "stale");
  await expect(page.getByRole("alert")).toContainText("连续 3 次");
  await expect(page.locator(".timestamp")).toHaveText(stamp);
  await expect(page.locator(".capacity")).toContainText("32");
  await showScenario(page, "offline");
  await expect(page.locator(".metrics")).toHaveCount(0);
  await expect(page.getByText("恢复模拟连接")).toHaveCount(0);
  await page.getByRole("button", { name: "前往设置" }).click();
  await page.getByText("恢复模拟连接").click();
  await expect(page.getByLabel("模拟场景")).toHaveValue("online");
  await page.getByRole("button", { name: "前往概览" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByText("5m", { exact: true }).click();
  await page.locator("#plot").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#plot")).toHaveAttribute(
    "aria-valuetext",
    /14:29:00/,
  );
  await page.getByRole("button", { name: "数据表" }).click();
  await expect(page.locator("dialog tbody tr")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await showScenario(page, "stale");
  await expect(page.locator("#plot")).toHaveAttribute("aria-valuemax", "5");
  await showScenario(page, "idle");
  await expect(page.locator(".empty")).toContainText("当前时段暂无应用");
  await expect(page.locator(".capacity")).toContainText("0 / 40 GiB");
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
          connection: { id: "test", name: "测试集群", url: "http://rm.invalid" },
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
        let first = 3, last = row.length - 1;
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
        await expect(page.locator(".cluster")).toContainText(
          lang === "en" ? "Mock data" : "模拟数据",
        );
      }
    }
  }
});

test("加载、空闲、状态与队列组合筛选及返回", async ({ page }) => {
  await showScenario(page, "loading");
  await expect(page.locator(".skeleton")).toBeVisible();
  await expect(page.locator(".metrics")).toHaveCount(0);
  await showScenario(page, "idle");
  await expect(page.locator(".metricValue strong")).toHaveText([
    "4",
    "0",
    "0",
    "0",
  ]);
  await showScenario(page, "online");
  await page.locator(".metric").nth(1).locator("button").click();
  await expect(page.locator("main tbody tr")).toHaveCount(6);
  const state = page.locator(".filters select").last();
  const queue = page.locator(".filters select").first();
  await expect(state).toHaveValue("RUNNING");
  await queue.selectOption("default");
  await expect(page.locator("main tbody")).toHaveCount(0);
  await state.selectOption("FAILED");
  await page.locator("main tbody .app").click();
  await expect(page.locator("dialog")).toContainText("输入路径不存在");
  await page.locator("dialog button").first().click();
  await state.selectOption("SUCCEEDED");
  await queue.selectOption("production");
  await expect(page.locator("main tbody tr")).toHaveCount(1);
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("集群概览");
  await page.goForward();
  await expect(page.locator("h1")).toHaveText("作业中心");
});

test("三个时间窗口、键盘边界与数据表一致", async ({ page }) => {
  for (const minutes of [5, 15, 30]) {
    await page
      .getByRole("button", { name: minutes + "m", exact: true })
      .click();
    const plot = page.locator("#plot");
    await plot.focus();
    await plot.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuenow", String(minutes));
    await expect(plot).toHaveAttribute("aria-valuetext", /14:30:00/);
    for (let i = 0; i <= minutes; i++) await plot.press("ArrowLeft");
    await expect(plot).toHaveAttribute("aria-valuenow", "0");
    const readout = await plot.getAttribute("aria-valuetext");
    await plot.press("Escape");
    await page.locator(".legend button").click();
    const rows = page.locator("dialog tbody tr");
    await expect(rows).toHaveCount(minutes + 1);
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
  await header.getByRole("button", { name: "切换主题" }).click();
  await expect(page.locator("body")).toHaveClass(/night/);
  await header.getByRole("button", { name: "English" }).click();
  await expect(heading).toHaveText("Settings");
  await expect(page.locator("html")).not.toHaveAttribute("data-saw-ripple");
  expect(
    await page.evaluate(() => "flow" in Reflect.get(window, "optics")),
  ).toBe(false);
});

test("导航高光只更新局部，主题切换不逐帧重绘 WebGL", async ({ page }) => {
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
  await page.getByRole("button", { name: "切换主题" }).click();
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

test("禁用 WebGL 2 后控件禁用且模拟监控仍可操作", async ({ page }) => {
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
  await showScenario(page, "pressure");
  await expect(page.locator(".capacity")).toContainText("32 / 40");
});

test("无后端的 Vite 预览只显示离线入口，不发配置或采集请求", async ({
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
        await expect(page.locator(".connection .badge")).toHaveText("离线预览");
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.locator(".cluster")).toContainText("模拟数据");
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
  await button("我的作业").click();
  await expect(page).toHaveURL(/#runs$/);
  await button("作业中心").click();
  await expect(button("我的作业")).toHaveAttribute("aria-pressed", "true");
  await page.locator("nav button").evaluateAll((tabs) => {
    for (const i of [2, 3, 4]) (tabs[i] as HTMLElement).click();
  });
  await expect(page.locator("h1")).toHaveText("设置");
  await page.locator("#tune").click();
  await expect(page.locator("#inspector")).toBeVisible();
  await page.locator("h1").click();
  await expect(page.locator("#inspector")).toBeHidden();
});

test("作业名称校验、返回修改、停止、重试与会话历史", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("作业中心").click();
  await button("我的作业").click();
  await expect(page.locator("main")).toContainText("暂无演练记录");
  await button("选择模板").click();
  const name = page.getByLabel("作业名称");
  await name.fill("   ");
  await expect(button("核对作业")).toBeDisabled();
  await name.fill("第一次词频");
  await button("切换主题").click();
  await button("English").click();
  await expect(page.getByLabel("Job name")).toHaveValue("第一次词频");
  await button("中文").click();
  await expect(name).toHaveValue("第一次词频");
  await page.locator(".studio select").selectOption("analytics");
  await button("核对作业").click();
  await expect(page.locator(".review")).toContainText("words.txt · v1");
  await button("返回编辑").click();
  await expect(name).toHaveValue("第一次词频");
  await name.fill("蓝色和绿色");
  await button("核对作业").click();
  await expect(page.locator(".review")).toContainText("analytics");
  await button("开始演练").click();
  await button("停止演练").click();
  await expect(page.locator(".studio .badge")).toHaveText("已取消");
  await expect(page.locator(".studio table")).toHaveCount(0);
  await button("重新演练").click();
  await expect(name).toHaveValue("蓝色和绿色");
  await expect(page.locator(".studio select")).toHaveValue("analytics");
  await button("核对作业").click();
  await button("开始演练").click();
  await button("English").click();
  await expect(page.locator(".stage")).toHaveText("Sample verified", {
    timeout: 8500,
  });
  await expect(page.locator(".studio tbody td")).toHaveText([
    "blue",
    "2",
    "green",
    "1",
  ]);
  await expect(page.locator(".studio-list button")).toHaveCount(2);
  await page.locator(".studio-list button").last().click();
  await expect(page.locator(".studio .badge")).toHaveText("Cancelled");
  await page.reload();
  await expect(page.locator(".studio-list")).toHaveCount(0);
  await expect(page.locator(".studio.empty")).toBeVisible();
});

test("窄屏数据预览、订单模板关联、金额校验与 CSV 下载", async ({ page }) => {
  const { readFile } = await import("node:fs/promises");
  await page.setViewportSize({ width: 320, height: 810 });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("切换主题").click();
  await button("数据管理").click();
  await page.getByRole("button", { name: /orders.csv/ }).click();
  await expect(page.locator("pre")).toContainText("A105");
  await expect(page.locator(".file-actions button")).toHaveCount(2);
  await button("每日订单汇总").click();
  await expect(
    page.locator('.studio-list [aria-pressed="true"]'),
  ).toBeInViewport({ ratio: 0.9 });
  await expect(page.locator(".file-preview")).toContainText("orders.csv");
  await button("查看输入").click();
  await expect(page.locator("pre")).toContainText("A105");
  await page.goBack();
  await button("核对作业").click();
  await button("开始演练").click();
  await expect(page.locator("tbody td")).toHaveText(
    ["2026-01-08", "2", "388.00", "2026-01-09", "3", "214.00"],
    { timeout: 8500 },
  );
  const saved = page.waitForEvent("download");
  await page.getByRole("link", { name: "下载 CSV" }).click();
  const file = await saved;
  expect(file.suggestedFilename()).toBe("daily-demo.csv");
  expect(await readFile(await file.path(), "utf8")).toContain(
    "2026-01-08,2,388.00\r\n2026-01-09,3,214.00",
  );
  expect(
    await page.evaluate(() => document.body.scrollWidth <= innerWidth),
  ).toBeTruthy();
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

test("异步预览独立伸缩时玻璃底板跟随面板", async ({ page }) => {
  await page.getByRole("button", { name: "数据管理", exact: true }).click();
  const panels = page.locator(".studio-grid > [data-glass]");
  await expect(panels).toHaveCount(2);
  test.skip(
    !(await page
      .locator("html")
      .evaluate((el) => el.classList.contains("gpu"))),
    "当前浏览器未启用 WebGL 2",
  );
  // The left column keeps the grid height constant when the preview changes.
  await panels.first().evaluate((el) => (el.style.height = "650px"));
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
        .querySelector(".studio-grid > [data-glass]:last-child")!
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
