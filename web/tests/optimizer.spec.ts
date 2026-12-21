import { test, expect } from "@playwright/test";
import { resolve } from "node:path";
import { serveMonitor } from "./monitor-fixture";

test("自动优化预览不执行，刷新不重复提交，停止有确认，双语窄屏无溢出", async ({
  page,
}) => {
  const entry = "http://127.0.0.1:17301/";
  await serveMonitor(page, resolve("dist/index.html"), entry);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const checked = "2026-01-01T00:00:00Z";
  const tasks = ["wordcount", "keywords"].map((template, i) => ({
    template,
    input: "file" + i,
  }));
  const experiment = {
    id: "exp",
    spec: {
      name: "批处理",
      tasks,
      queue: "default",
      limit: 2,
      critical: "keywords",
      repeats: 1,
      budget: 4,
      deadlineSeconds: null,
    },
    started: checked,
    created: checked,
    ended: checked,
    cluster: "12345678",
    checked,
    mode: "local",
    actor: "worker",
    root: "/work",
    state: "SUCCEEDED",
    rounds: [1, 2].map((limit) => ({
      limit,
      tasks: tasks.map((x) => ({
        ...x,
        file: "t",
        sha: "hash",
        version: 1,
        apps: [],
      })),
    })),
  };
  const writes: string[] = [];
  let item: Record<string, unknown> | undefined;
  let state = "READY";
  await page.route("**/api/v1/work/**", async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    const current = () => ({
      search: {
        id: "search",
        draft: item,
        state,
        created: checked,
        started: state === "READY" ? null : checked,
        ended: state === "CANCELLED" ? checked : null,
        trials: [],
        issue: "",
      },
      candidates: [],
      verdict: null,
      runs: [],
    });
    if (url.pathname.endsWith("/experiments"))
      return route.fulfill({ json: [experiment] });
    if (!url.pathname.includes("/optimizations")) return route.fallback();
    if (request.method() === "GET")
      return route.fulfill({
        json: {
          items: item ? [current()] : [],
          versions: [],
          activeExperiment: state === "RUNNING" ? "exp" : null,
        },
      });
    writes.push(url.pathname.split("/").pop()!);
    if (url.pathname.endsWith("/optimizations")) {
      expect(request.headers()["x-yarnpilot-client"]).toBe(checked);
      expect(request.headers()["idempotency-key"]).toMatch(/^[0-9a-f]{32}$/);
      item = request.postDataJSON();
    } else if (url.pathname.endsWith("/start")) state = "RUNNING";
    else if (url.pathname.endsWith("/stop")) state = "CANCELLED";
    return route.fulfill({ json: current() });
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.goto(entry + "index.html?view=optimize#experiments");
  await expect(button("自动优化")).toHaveAttribute("aria-pressed", "true");
  await page.locator("[name=repeats]").fill("2");
  await page.locator("[name=maxRounds]").fill("4");
  await expect(page.locator(".optimizer [role=alert]")).toContainText("预算");
  await page.locator("[name=maxRounds]").fill("6");
  await button("预览优化方案").click();
  await expect(page.locator(".optimizer-summary")).toContainText("12");
  expect(item).toMatchObject({
    experiment: "exp",
    rules: { repeats: 2, maxRounds: 6, candidates: [1, 2] },
  });
  expect(writes).toEqual(["optimizations"]);
  await button("确认启动优化").click();
  await expect(button("停止优化")).toBeVisible();
  await page.reload();
  await button("停止优化").click();
  await button("取消").click();
  expect(writes).toEqual(["optimizations", "start"]);
  await button("停止优化").click();
  await button("确认停止").click();
  await expect(page.locator(".optimizer-summary")).toContainText("已停止");
  expect(writes).toEqual(["optimizations", "start", "stop"]);
  await button("新建优化").click();
  await expect(button("预览优化方案")).toBeVisible();
  for (const width of [390, 360, 768, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth), {
        message: "width " + width,
      })
      .toBe(width);
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await button("English").click();
  await expect(button("Review plan")).toBeVisible();
  expect(errors).toEqual([]);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(390);
});
