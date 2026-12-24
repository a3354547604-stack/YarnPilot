import { chooseOption } from "./choose";
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { serveMonitor } from "./monitor-fixture";

const entry = "http://127.0.0.1:17301/";
const checked = "2026-01-01T00:00:00Z";
const target = entry + "index.html?view=optimize&experiment=exp";
async function setup(page: Page) {
  await serveMonitor(page, resolve("dist/index.html"), entry);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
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
  await page.route("**/api/v1/work/experiments", (route) =>
    route.fulfill({ json: [experiment, { ...experiment, id: "exp2" }] }),
  );
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  return { button, errors };
}

test("自动优化预览不执行，刷新不重复提交，停止有确认，双语窄屏无溢出", async ({
  page,
}) => {
  const { button, errors } = await setup(page);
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
  await page.goto(entry + "index.html?view=optimize#experiments");
  await expect(button("自动优化")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".optimizer-options")).not.toContainText(/优先优化|关键作业/);
  await page.locator("[name=repeats]").fill("2");
  await page.locator("[name=maxRounds]").fill("4");
  await expect(page.locator(".optimizer [role=alert]")).toContainText("预算");
  await page.locator("[name=maxRounds]").fill("6");
  await button("预览优化方案").click();
  await expect(page.locator(".optimizer-summary")).toContainText("12");
  expect(item).toMatchObject({
    experiment: "exp",
    rules: { goal: "BATCH", deadlineSeconds: null, repeats: 2, maxRounds: 6, candidates: [1, 2] },
  });
  expect(writes).toEqual(["optimizations"]);
  await button("修改参数").click();
  await expect(page.locator("[name=repeats]")).toHaveValue("2");
  await expect(page.locator("[name=maxRounds]")).toHaveValue("6");
  await page.locator("[name=maxRounds]").fill("4");
  await button("返回原方案").click();
  await expect(page.locator(".optimizer-summary")).toContainText("12");
  await button("数据管理").click();
  await button("作业中心").click();
  await expect(page).toHaveURL(/optimization=search#experiments/);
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

const rules = {
  candidates: [1, 2],
  baseline: 1,
  goal: "BATCH",
  repeats: 2,
  deadlineSeconds: null,
  timeoutSeconds: 600,
  totalSeconds: 3600,
  maxRounds: 6,
  thresholdPercent: 5,
};

function record(id: string, state = "FINISHED") {
  const ended = state === "FINISHED" ? checked : null;
  return {
    search: {
      id,
      state,
      ended,
      created: checked,
      issue: "",
      started: state === "READY" ? null : checked,
      draft: { experiment: "exp", rules, revision: 0, replay: null },
      trials: ended
        ? [
            {
              phase: "SEARCH",
              started: checked,
              ended,
              issue: "",
              limit: 1,
              elapsedMs: 2000,
              criticalMs: 1000,
              ids: ["private-run-id"],
              load: { running: 0, user: "private-user" },
            },
          ]
        : [],
    },
    candidates: [],
    verdict: ended
      ? { reason: "RECOMMENDED", winner: 2, gain: 0.5, retestGain: 0.4 }
      : null,
    runs: ended
      ? [
          [
            {
              id: "private-run-id",
              state: "SUCCEEDED",
              apps: ["application_123_456"],
            },
          ],
        ]
      : [],
  };
}

test("停用客户端后仍可回看和导出优化结果，不能重新启动、采用或恢复", async ({
  page,
}) => {
  const { button, errors } = await setup(page);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.method());
  });
  await page.route("**/work/client", (r) =>
    r.fulfill({ contentType: "application/json", body: "null" }),
  );
  await page.route("**/work/optimizations?*", (r) =>
    r.fulfill({
      json: {
        items: r.request().url().endsWith("=exp")
          ? [record("finished"), record("plan", "READY")]
          : [],
        versions: [
          { search: "finished", limit: 2, number: 1 },
          { search: "finished", limit: 1, number: 2 },
        ],
        activeExperiment: null,
      },
    }),
  );
  await page.goto(target + "#experiments");
  await expect(page.locator(".optimizer-verdict")).toBeVisible();
  await expect(button("导出脱敏结果")).toBeVisible();
  for (const name of [
    "新建实验",
    "新建优化",
    "预览复跑",
    "恢复",
    "采用建议",
    "停止优化",
  ])
    await expect(button(name)).toHaveCount(0);
  await chooseOption(page.getByRole("combobox", { name: "优化历史" }), "plan");
  await expect(page.locator(".optimizer")).toContainText("待确认");
  await expect(button("确认启动优化")).toHaveCount(0);
  await chooseOption(page.getByRole("combobox", { name: "实验历史" }), "exp2");
  await expect(page.locator(".optimizer")).toContainText("此实验暂无优化记录");
  await expect(button("预览优化方案")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("已结束的优化显示记录数，并解释快慢接近时为何保留基线", async ({
  page,
}) => {
  const { button } = await setup(page);
  const item = {
    ...record("kept"),
    candidates: [
      { limit: 1, count: 2, elapsedMs: 1050, criticalMs: 500, issue: "" },
      { limit: 2, count: 2, elapsedMs: 1000, criticalMs: 520, issue: "" },
      {
        limit: 3,
        count: 2,
        elapsedMs: 800,
        criticalMs: 420,
        issue: "OUTPUT_MISMATCH",
      },
    ],
    verdict: {
      reason: "KEEP_BASELINE",
      winner: null,
      gain: null,
      retestGain: null,
    },
  };
  await page.route("**/work/optimizations?*", (route) =>
    route.fulfill({
      json: { items: [item], versions: [], activeExperiment: null },
    }),
  );
  await page.goto(target + "#experiments");
  await expect(page.locator(".optimizer-verdict")).toContainText("慢 5.00%");
  await expect(page.locator(".optimizer-budget")).toContainText(
    "1 个关联 YARN 应用",
  );
  await expect(page.locator(".optimizer-budget")).not.toContainText("预计");
  await expect(button("采用建议")).toHaveCount(0);
});

test("重选优化标签和刷新保留历史，切换实验不沿用旧编号", async ({ page }) => {
  const { button, errors } = await setup(page);
  await page.route("**/work/optimizations?*", (route) =>
    route.fulfill({
      json: {
        items: route.request().url().endsWith("=exp")
          ? [record("new"), record("old")]
          : [],
        activeExperiment: null,
        versions: [],
      },
    }),
  );
  await page.goto(target + "&optimization=old#experiments");
  const history = page.getByRole("combobox", { name: "优化历史" });
  await expect(history).toHaveAttribute("value", "old");
  await button("自动优化").click();
  expect(new URL(page.url()).searchParams.get("optimization")).toBe("old");
  await page.reload();
  await expect(history).toHaveAttribute("value", "old");
  await chooseOption(page.getByRole("combobox", { name: "实验历史" }), "exp2");
  await expect(button("自动优化")).toHaveAttribute("aria-pressed", "true");
  await expect(button("预览优化方案")).toBeVisible();
  expect(new URL(page.url()).searchParams.has("optimization")).toBe(false);
  expect(errors).toEqual([]);
});

test("优化参数随实验保留，半填数值和手工预算不丢失，版本变更后不复用", async ({
  page,
}) => {
  const { button, errors } = await setup(page);
  const writes: string[] = [];
  let versions: { limit: number; number: number; search: string }[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET") writes.push(req.method());
  });
  await page.route("**/work/optimizations?*", (r) =>
    r.fulfill({ json: { items: [], activeExperiment: null, versions } }),
  );
  await page.goto(target + "#experiments");
  const history = page.getByRole("combobox", { name: "实验历史" });
  const budget = page.locator("input[name=maxRounds]");
  const repeats = page.locator("input[name=repeats]");
  const gain = page.locator("input[name=thresholdPercent]");
  await budget.fill("5");
  await repeats.fill("4");
  await gain.clear();
  await chooseOption(history, "exp2");
  await expect(budget).toHaveValue("8");
  await expect(gain).toHaveValue("5");
  await budget.fill("3");
  await chooseOption(history, "exp");
  await expect(budget).toHaveValue("5");
  await expect(gain).toHaveValue("");
  await expect(repeats).toHaveValue("4");
  await button("运行记录").click();
  await button("性能实验").click();
  await expect(gain).toHaveValue("");
  await repeats.fill("5");
  await expect(budget).toHaveValue("5");
  await button("放弃参数草稿").click();
  await button("继续编辑").click();
  await expect(budget).toHaveValue("5");
  await button("放弃参数草稿").click();
  await button("确认放弃").click();
  await expect(budget).toHaveValue("8");
  await expect(repeats).toHaveValue("3");
  await expect(gain).toHaveValue("5");
  versions = [{ limit: 2, number: 1, search: "old" }];
  await chooseOption(history, "exp2");
  await expect(budget).toHaveValue("8");
  await expect(page.locator(".optimizer [role=alert]")).toContainText(
    "POLICY_CHANGED",
  );
  await expect(page.locator(".draft-note")).toHaveCount(0);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test("重填每档重复次数、切换候选时保留手工预算，必填框清空不写入", async ({
  page,
}) => {
  const { button } = await setup(page);
  const writes: unknown[] = [];
  await page.route("**/work/optimizations**", (route) => {
    if (route.request().method() === "POST")
      writes.push(route.request().postDataJSON());
    return route.fulfill({
      json: { items: [], versions: [], activeExperiment: null },
    });
  });
  await page.goto(target + "#experiments");
  const rounds = page.locator("[name=maxRounds]");
  const repeats = page.locator("[name=repeats]");
  await rounds.fill("5");
  await repeats.clear();
  await expect(repeats).toHaveValue("");
  await button("预览优化方案").click();
  expect(writes).toEqual([]);
  await repeats.fill("4");
  await expect(rounds).toHaveValue("5");
  const limit = page.locator(".optimizer .exp-choices input").last();
  await limit.uncheck();
  await limit.check();
  await expect(rounds).toHaveValue("5");
  await expect(page.locator(".optimizer-budget")).toContainText("10");
  await expect(page.locator(".optimizer [role=alert]")).toContainText("预算");
  const gain = page.locator("[name=thresholdPercent]");
  await gain.clear();
  await expect(gain).toHaveValue("");
  await button("预览优化方案").click();
  expect(writes).toEqual([]);
  await gain.fill("0");
  await expect(page.locator(".optimizer-budget")).toContainText("10");
  await rounds.fill("11");
  await repeats.fill("5");
  await expect(page.locator(".optimizer-budget")).toContainText("22");
});

test("启动已确认但列表断线时保留新状态，终态关闭停止确认", async ({ page }) => {
  const { button, errors } = await setup(page);
  let state = "READY",
    online = true,
    starts = 0;
  await page.route("**/work/optimizations**", (route) => {
    if (route.request().method() === "POST") {
      starts++;
      state = "RUNNING";
      online = false;
      return route.fulfill({ json: record("search", state) });
    }
    if (!online) return route.fulfill({ status: 503, json: { code: "DOWN" } });
    return route.fulfill({
      json: {
        items: [record("search", state)],
        versions: [],
        activeExperiment: state === "RUNNING" ? "exp" : null,
      },
    });
  });
  await page.goto(target + "#experiments");
  await button("确认启动优化").click();
  await expect(button("停止优化")).toBeVisible();
  await expect(button("确认启动优化")).toHaveCount(0);
  await expect(page.locator(".optimizer [role=alert]")).toContainText(
    "读取失败",
  );
  await button("停止优化").click();
  await expect(button("确认停止")).toBeVisible();
  state = "FINISHED";
  online = true;
  await expect(page.locator(".optimizer-verdict")).toContainText("复测");
  await expect(button("确认停止")).toHaveCount(0);
  expect(starts).toBe(1);
  expect(errors).toEqual([]);
});

test("版本采用后不可重复采用，旧预览失效，脱敏导出排除运行和扩展字段", async ({
  page,
}) => {
  const { button, errors } = await setup(page);
  const writes: unknown[] = [];
  const versions = [1, 2].map((limit) => ({
    number: limit,
    limit,
    search: "done",
    restoredFrom: null,
    created: checked,
  }));
  await page.route("**/work/optimizations**", (route) => {
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON());
      return route.fulfill({ json: { versions } });
    }
    return route.fulfill({
      json: {
        items: [record("done"), record("old", "READY")],
        versions: writes.length ? versions : [],
        activeExperiment: null,
      },
    });
  });
  await page.goto(target + "#experiments");
  await button("采用建议").click();
  await expect(page.locator('.optimizer [role="group"]')).toContainText(
    "×1 → ×2",
  );
  await button("确认采用").dblclick();
  await expect(button("采用建议")).toHaveCount(0);
  await expect(page.locator(".optimizer-policies")).toContainText("当前");
  expect(writes).toEqual([{ revision: 0, restore: null }]);
  const download = page.waitForEvent("download");
  await button("导出脱敏结果").click();
  const body = await readFile(await (await download).path(), "utf8");
  expect(JSON.parse(body).trials[0].load.running).toBe(0);
  expect(body).not.toMatch(/private-|application_|"exp"/);
  await chooseOption(page.getByRole("combobox", { name: "优化历史" }), "old");
  await expect(button("确认启动优化")).toBeDisabled();
  expect(errors).toEqual([]);
});
