import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { entry, reading, serveMonitor } from "./monitor-fixture";

test.beforeEach(async ({ page }) => {
  await serveMonitor(page, resolve("dist/index.html"));
});

test("切换子页保留标题和集群入口，设置页不重复提供管理入口", async ({
  page,
}) => {
  await page.goto(entry + "#applications");
  const heading = page.locator(".heading");
  await expect(heading.locator(".signal:visible")).toHaveText("监控正常");
  await expect(heading.locator(".job-guidance")).toContainText("其他工具");
  const source = heading.locator("summary");
  const original = await source.elementHandle(),
    title = await heading.locator("h1").elementHandle();
  await page.getByRole("button", { name: "运行记录", exact: true }).click();
  await expect(heading.locator(".source-note")).toHaveText("本机记录");
  await expect(heading.locator(".job-guidance")).toContainText("多个 YARN 应用");
  await expect(heading.locator(".monitor-readout")).toHaveCount(0);
  await expect(heading.locator(".badge")).toHaveCount(0);
  expect(await original!.evaluate((e) => e.isConnected)).toBe(true);
  expect(await title!.evaluate((e) => e.isConnected)).toBe(true);
  await source.press("Enter");
  const panel = page.locator(".live-meta");
  await expect(panel).toContainText("http://rm.invalid");
  await expect(panel).toContainText("worker");
  await expect(panel).toContainText("hdfs://test/work");
  await expect(panel).toContainText("UTC+8");
  await expect(panel).not.toContainText("未上报或不适用");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(source).toBeFocused();
  await source.click();
  await page.getByRole("button", { name: "管理连接" }).click();
  await expect(page).toHaveURL(entry + "#settings");
  await expect(heading.locator(".source-details summary")).toHaveText(
    "测试集群",
  );
  expect(await original!.evaluate((e) => e.isConnected)).toBe(true);
  await source.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("button", { name: "管理连接" })).toHaveCount(0);
  await expect(panel.locator(".signal")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".connection")).toBeVisible();
});

test("队列运行数可下钻，再次搜索和查看作业后返回保留筛选", async ({ page }) => {
  const snapshot = reading();
  const runId = "a".repeat(32);
  snapshot.applications[0] = {
    ...snapshot.applications[0],
    name: "yp-" + runId,
    run: { id: runId, name: "词频汇总" },
  };
  await page.route("**/clusters/test/overview", (r) =>
    r.fulfill({ json: snapshot }),
  );
  await page.goto(entry + "#queues");
  await page.locator(".wait.running").first().click();
  const search = page.getByRole("searchbox");
  await expect(page.locator(".filters .glass-select").first()).toHaveText(
    "production",
  );
  await expect(page.locator(".filters .glass-select").last()).toHaveAttribute(
    "value",
    "RUNNING",
  );
  await search.fill("yp-" + runId);
  await page.getByRole("button", { name: "搜索 YARN 应用" }).click();
  await expect(search).toHaveValue("yp-" + runId);
  await search.fill("词频");
  await page.getByRole("button", { name: "作业模板", exact: true }).click();
  await page.getByRole("button", { name: "YARN 应用", exact: true }).click();
  await expect(search).toHaveValue("词频");
  await expect(page.locator(".filters .glass-select").first()).toHaveText(
    "production",
  );
  await page.getByRole("button", { name: "词频汇总" }).click();
  await expect(
    page.getByRole("button", { name: "复制应用 ID", exact: true }),
  ).toBeVisible();
  await expect(page.locator("dialog")).toContainText("yp-" + runId);
  await page.getByRole("link", { name: "查看作业运行记录" }).click();
  await expect(page).toHaveURL(entry + "?run=" + runId + "#runs");
  await expect(page.locator(".evidence-back")).toHaveCount(0);
  await page.goBack();
  await expect(search).toHaveValue("词频");
  await expect(page.locator(".filters .glass-select").first()).toHaveText(
    "production",
  );
  const clear = page.getByRole("button", { name: "清除筛选" });
  await clear.click();
  await expect(clear).toBeDisabled();
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: "SkuSummary" }).click();
  await expect(page.locator("dialog")).not.toContainText("查看作业运行记录");
});

test("窄屏长连接名称可展开，移动焦点和点按外部关闭", async ({ page }) => {
  const snapshot = reading();
  snapshot.profile = {
    ...snapshot.profile,
    name: "实验环境与离线计算".repeat(6),
  };
  await page.route("**/api/v1/settings", (r) =>
    r.fulfill({
      json: {
        connection: snapshot.profile,
        preferences: { language: "zh", theme: "dark" },
        check: null,
      },
    }),
  );
  await page.route("**/clusters/test/overview", (r) =>
    r.fulfill({ json: snapshot }),
  );
  await page.setViewportSize({ width: 320, height: 580 });
  await page.goto(entry + "#overview");
  const source = page.locator(".source-details summary");
  const panel = page.locator(".live-meta");
  await source.click();
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("animation-name", "none");
  await expect(panel).toContainText(snapshot.profile.name);
  const bounds = (await panel.boundingBox())!;
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.locator("h1").click();
  await expect(panel).toBeHidden();
  await source.click();
  await page.locator("nav button").first().focus();
  await expect(panel).toBeHidden();
});

test("HBase 初次读取失败可原地重试，不把无数据当成未配置", async ({ page }) => {
  let fail = true;
  await page.route("**/api/v1/work/hbase", (r) =>
    fail
      ? r.fulfill({ status: 503, json: { code: "HB_OFFLINE" } })
      : r.fulfill({ json: { config: null, tickets: [], sources: [] } }),
  );
  await page.goto(entry + "#metrics");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText("未配置", { exact: true })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "重新读取同步状态" }).click();
  await expect(page.getByText("未配置", { exact: true })).toBeVisible();
  await expect(page.locator(".monitor-readout")).toHaveCount(0);
});

test("移动端三张监控列表可以完整阅读，不用横向滚动", async ({ page }) => {
  const snapshot = reading();
  snapshot.applications[0].name = "job-" + "ab".repeat(40);
  snapshot.applications[0].queue = "root." + "etl".repeat(16);
  await page.route("**/clusters/test/overview", (r) =>
    r.fulfill({ json: snapshot }),
  );
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto(entry + "#overview");
  for (const route of ["applications", "nodes", "queues"]) {
    await page.goto(entry + "#" + route);
    await expect(page.locator("main")).toHaveAttribute("data-page", route);
    const list = page.locator(".listing .scroll");
    await expect(list).toBeVisible();
    expect(
      await list.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(
      list.locator("tbody tr").first().locator("td").last(),
    ).toBeVisible();
  }
});

test("英文状态不会在单词中间断行，集群标题不沿用大号指标数字的字距", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(entry + "#applications");
  await page.getByRole("button", { name: "English", exact: true }).click();
  await expect(
    page.locator(".listing .badge").filter({ hasText: "Succeeded" }).first(),
  ).toBeVisible();
  const wraps = await page.locator(".listing .badge").evaluateAll((items) =>
    items
      .filter((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length > 1;
      })
      .map((el) => el.textContent),
  );
  expect(wraps).toEqual([]);
  await page.locator(".source-details summary").click();
  await expect(page.locator(".context-title strong")).toHaveCSS(
    "letter-spacing",
    "normal",
  );
});

test("动画开启时快速往返不更换页头，展开连接卡可中途收起再打开", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(entry + "#nodes");
  const details = page.locator(".source-details");
  const title = await page.locator(".heading h1").elementHandle();
  const summary = details.locator("summary");
  await summary.click();
  await summary.click();
  await summary.click();
  await expect(details.locator(".live-meta")).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await expect(details.locator(".live-meta")).toBeHidden();
  for (const name of ["队列监控", "节点监控", "队列监控"]) {
    await page.getByRole("button", { name, exact: true }).click();
    expect(
      await title!.evaluate(
        (el) => el === document.querySelector(".heading h1"),
      ),
    ).toBe(true);
  }
  await expect(page.locator("main")).toHaveAttribute("data-page", "queues");
});
