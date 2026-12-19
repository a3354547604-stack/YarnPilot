import { test, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const entry = pathToFileURL(resolve("dist/index.html")).href;
test.beforeEach(async ({ page }) => {
  await page.goto(entry);
  await expect(page.locator("h1")).toHaveText("集群概览");
});
test("按队列定位等待应用，保留筛选与模拟来源", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("设置").click();
  await page.getByLabel("模拟场景").selectOption("pressure");
  await button("前往概览").click();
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
  const menu = page.getByLabel("模拟场景");
  await menu.selectOption("pressure");
  const stamp = await page.locator(".timestamp").innerText();
  await menu.selectOption("stale");
  await expect(page.getByRole("alert")).toContainText("连续 3 次");
  await expect(page.locator(".timestamp")).toHaveText(stamp);
  await expect(page.locator(".capacity")).toContainText("32");
  await menu.selectOption("offline");
  await expect(page.locator(".metrics")).toHaveCount(0);
  await page.getByText("恢复模拟连接").click();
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
  await menu.selectOption("stale");
  await expect(page.locator("#plot")).toHaveAttribute("aria-valuemax", "5");
  await menu.selectOption("idle");
  await expect(page.locator(".empty")).toContainText("当前时段暂无应用");
  await expect(page.locator(".capacity")).toContainText("0 / 40 GiB");
});
test("启用动效时能拖动导航、切换玻璃预设和关闭面板", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const buttons = page.locator("#workspace nav button");
  await buttons.first().dragTo(buttons.nth(3));
  await expect(page.locator("#workspace h1")).toHaveText("资源监控");
  await expect(page.locator(".outgoing")).toHaveCount(0);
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
  const menu = page.getByLabel("模拟场景");
  await menu.selectOption("loading");
  await expect(page.locator(".skeleton")).toBeVisible();
  await expect(page.locator(".metrics")).toHaveCount(0);
  await menu.selectOption("idle");
  await expect(page.locator(".metricValue strong")).toHaveText([
    "4",
    "0",
    "0",
    "0",
  ]);
  await menu.selectOption("online");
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
  await page.getByLabel("模拟场景").selectOption("pressure");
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
