import { chooseOption } from "./choose";
import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { mkdtemp, readFile, rm as removeTestDir } from "node:fs/promises";
import { tmpdir } from "node:os";

const java = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", "java")
  : "java";
const jar = resolve("../server/target/yarnpilot.jar");
let service: ChildProcess | undefined;

async function start(folder: string, artifact = jar) {
  // The OS can assign a port that Chrome rejects before sending any HTTP request.
  for (let attempt = 0; attempt < 3; attempt++) {
    const base = await launchService(folder, artifact);
    if (!["5060", "5061", "6000", "10080"].includes(new URL(base).port))
      return base;
    await stop();
  }
  throw Error("No browser-compatible test port assigned");
}

async function launchService(folder: string, artifact: string) {
  const proc = (service = spawn(
    java,
    ["-jar", artifact, "--server.port=0", "--yarnpilot.data-dir=" + folder],
    { windowsHide: true },
  ));
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Startup timed out")), 20000);
    let log = "";
    proc.stdout.on("data", (chunk) => {
      log += chunk.toString();
      const port = log.match(/Tomcat started on port (\d+)/)?.[1];
      if (port) {
        clearTimeout(timer);
        resolve("http://127.0.0.1:" + port);
      }
    });
    proc.stderr.on("data", (chunk) => {
      log += chunk.toString();
    });
    proc.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.once("exit", () => {
      clearTimeout(timer);
      reject(Error(log.slice(-1200)));
    });
  });
}
async function stop() {
  if (service?.pid && service.exitCode === null) {
    const done = once(service, "exit");
    service.kill();
    await done;
  }
  service = undefined;
}

test("独立数据库和本机只读端点，重启重新探测、保存与清除", async ({
  page,
}, info) => {
  test.setTimeout(75000);
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-test-"));
  let denied = false,
    calls = 0;
  const rm = createServer((req, res) => {
    if (req.url !== "/ws/v1/cluster/info" || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    calls++;
    res.writeHead(denied ? 403 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ clusterInfo: { id: 1700000001000 } }));
  });
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const name = page.locator('input[name="name"]'),
    url = page.locator('input[name="url"]');
  const result = page.locator(".connection .result");
  try {
    rm.listen(0, "127.0.0.1");
    await once(rm, "listening");
    const addr = rm.address();
    if (typeof addr !== "object" || !addr)
      throw Error("Test listener unavailable");
    const root = "http://127.0.0.1:" + addr.port;
    const base = await start(data);
    await page.goto(base + "/#settings");
    await expect(name).toBeEnabled();
    await expect(page.locator(".cluster")).toHaveCount(0);
    await expect(name).toHaveValue("");
    await name.fill("课程实验");
    await url.fill(root + "/invalid");
    await button("保存并检查").click();
    await expect(url).toHaveAttribute("aria-invalid", "true");
    await expect(result).toContainText("根地址");
    expect(calls).toBe(0);
    await url.fill(root + "/");
    await button("测试连接").click();
    await expect(result).toContainText("集群信息可读");
    expect(
      (await (await page.request.get(base + "/api/v1/settings")).json())
        .connection,
    ).toBeNull();
    await button("保存并检查").click();
    await expect(result).toContainText("1700000001000");
    await expect(page.locator(".connection .badge")).toHaveText("已保存");
    await expect(url).toHaveValue(root);
    await expect(button("保存并检查")).toHaveCount(0);
    await url.press("Enter");
    await expect(result).toContainText("仅测试");
    expect(calls).toBe(3);
    await name.fill("临时改名");
    await expect(button("保存并检查")).toBeEnabled();
    await expect(
      page.locator(".connection .description").first(),
    ).toContainText("仍使用原连接");
    await name.fill("课程实验");
    await expect(button("保存并检查")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("settings.png") });
    await button("切换外观模式").click();
    await button("English").click();
    await expect(page.getByText("Saved locally")).toBeVisible();
    await stop();
    denied = true;
    await page.goto((await start(data)) + "/#settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body")).toHaveClass(/night/);
    await expect(name).toHaveValue("课程实验");
    await expect(url).toHaveValue(root);
    await expect(result).toContainText("HTTP 403");
    await expect(result).not.toContainText("1700000001000");
    expect(calls).toBe(4);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("denied.png") });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByText("Saved locally")).toBeInViewport();
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      expect(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      ).toBeTruthy();
    }
    await button("Clear connection").click();
    await expect(button("Cancel")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(button("Clear connection")).toBeFocused();
    await button("Clear connection").click();
    await button("Cancel").click();
    await expect(name).toHaveValue("课程实验");
    await button("Clear connection").click();
    await button("Remove").click();
    await expect(name).toHaveValue("");
    await page.reload();
    await expect(page.locator(".connection .badge")).toHaveText(
      "Not configured",
    );
    await page.route(
      "**/api/v1/settings/preferences",
      (route) =>
        route.fulfill({ status: 503, json: { code: "STORAGE_UNAVAILABLE" } }),
      { times: 1 },
    );
    await button("Switch appearance mode").click();
    await expect(page.getByRole("alert")).toContainText(
      "Preferences not saved.",
    );
    await button("Retry").click();
    await expect(page.getByText("Saved locally")).toBeVisible();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body")).not.toHaveClass(/night/);
    await page.route("**/api/v1/settings", (route) => route.abort(), {
      times: 1,
    });
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("无法读取配置");
    await button("重试").click();
    await expect(name).toBeEnabled();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(errors).toEqual([]);
  } finally {
    await stop();
    rm.close();
    await removeTestDir(data, { recursive: true, force: true });
  }
});

test("只读采集、无权限、空集群与旧书签始终使用已保存的连接", async ({
  page,
}) => {
  test.setTimeout(45000);
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-live-"));
  let denied = true;
  const endpoints: Record<string, unknown> = {
    info: { clusterInfo: { id: 12345678 } },
    metrics: {
      clusterMetrics: {
        totalNodes: 0,
        activeNodes: 0,
        appsRunning: 0,
        totalMB: 0,
        allocatedMB: 0,
      },
    },
    nodes: { nodes: null },
    scheduler: { scheduler: { schedulerInfo: { type: "unavailable" } } },
    "apps?limit=100": { apps: {} },
  };
  const rm = createServer((req, res) => {
    const key = req.url?.replace("/ws/v1/cluster/", "") ?? "";
    if (req.method !== "GET" || !Object.hasOwn(endpoints, key))
      res.writeHead(404).end();
    else if (denied && key === "nodes") res.writeHead(403).end();
    else
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(endpoints[key]));
  });
  try {
    rm.listen(0, "127.0.0.1");
    await once(rm, "listening");
    const addr = rm.address();
    if (!addr || typeof addr === "string")
      throw Error("Test listener unavailable");
    const base = await start(data);
    const saved = await page.request.put(base + "/api/v1/settings/connection", {
      headers: { "X-YarnPilot": "1" },
      data: { name: "测试集群", url: "http://127.0.0.1:" + addr.port },
    });
    expect((await saved.json()).check.status).toBe("READABLE");
    await page.goto(base + "/#settings");
    await page.getByRole("link", { name: "查看实时监控" }).click();
    await expect(page.getByRole("alert")).toContainText("没有读取权限");
    await expect(page.locator(".metrics")).toHaveCount(0);
    await expect(page.locator(".cluster")).toContainText("暂无采样");
    denied = false;
    await expect(page.locator(".live-meta")).toContainText("12345678", {
      timeout: 9000,
    });
    await expect(page.locator(".monitor-readout .signal")).toHaveText(
      "监控正常",
    );
    await page.locator(".source-details summary").click();
    await expect(
      page.getByRole("link", { name: "打开原生 YARN" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".live-meta")).toBeHidden();
    await expect(page.locator(".metricValue strong")).toHaveText([
      "0",
      "0",
      "—",
      "0",
    ]);
    await expect(page.locator(".legend b")).toHaveText(["—", "—"]);
    await expect(page.locator(".chart")).toContainText("未上报总容量");
    await expect(page.locator(".chart")).toContainText("总容量为零");
    await expect(page.locator(".queueList")).toContainText("未提供叶队列数据");
    await expect(page.locator(".listing")).toContainText("暂无应用");
    await expect(page.locator("main")).not.toContainText(
      /NaN|Infinity|production/,
    );
    await page.locator("#plot").press("ArrowLeft");
    await page.locator("nav").getByRole("button", { name: "设置" }).click();
    await expect(page.locator("main")).not.toContainText(/模拟|样例|演练/);
    await expect(page.locator('a[href*="source="]')).toHaveCount(0);
    for (const hash of ["overview", "applications", "data", "jobs"]) {
      await page.goto(base + "/?source=mock#" + hash);
      await expect(page).toHaveURL(base + "/#" + hash);
      await expect(page.locator(".source-details summary")).toHaveText(
        "测试集群",
      );
      if (hash === "data" || hash === "jobs")
        await expect(page.locator(".monitor-readout")).toHaveCount(0);
      else
        await expect(page.locator(".monitor-readout .signal")).toHaveText(
          "监控正常",
        );
      await expect(page.locator(".sub-pages button")).toHaveCount(
        hash === "jobs" || hash === "applications" ? 4 : 0,
      );
      if (hash === "data" || hash === "jobs") {
        await expect(
          page.getByRole("button", { name: "配置作业客户端" }),
        ).toBeVisible();
        await expect(
          page.locator(".studio form, .studio input, .studio .primary"),
        ).toHaveCount(0);
        await expect(page.locator(".studio-list button")).toHaveCount(
          hash === "jobs" ? 5 : 0,
        );
      } else {
        await expect(page.locator("main")).toContainText("暂无应用");
      }
      await expect(page.locator("main")).not.toContainText(
        /production|模拟数据|作业演练/,
      );
    }
  } finally {
    await stop();
    rm.close();
    await removeTestDir(data, { recursive: true, force: true });
  }
});

test("运行状态差异、连续三次掉线、恢复、换地址与旧页面隔离", async ({
  page,
}) => {
  test.setTimeout(75000);
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-recovery-"));
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  let dropped = false;
  const payloads: Record<string, unknown> = {
    info: { clusterInfo: { id: 12345678 } },
    metrics: {
      clusterMetrics: {
        totalNodes: 1,
        activeNodes: 1,
        appsRunning: 1,
        totalMB: 4096,
        allocatedMB: 512,
        totalVirtualCores: 4,
        allocatedVirtualCores: 1,
      },
    },
    nodes: {
      nodes: { node: [{ nodeHostName: "test-worker", state: "RUNNING" }] },
    },
    scheduler: { scheduler: { schedulerInfo: { type: "test" } } },
    "apps?limit=100": {
      apps: {
        app: [
          {
            id: "application_12345678_0001",
            name: "test",
            state: "FINISHED",
            finalStatus: "SUCCEEDED",
          },
        ],
      },
    },
  };
  const rm = createServer((req, res) => {
    const key = req.url?.replace("/ws/v1/cluster/", "") ?? "";
    if (dropped) res.writeHead(503).end();
    else if (Object.hasOwn(payloads, key))
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(payloads[key]));
    else res.writeHead(404).end();
  });
  try {
    rm.listen(0, "127.0.0.1");
    await once(rm, "listening");
    const addr = rm.address();
    if (!addr || typeof addr === "string")
      throw Error("Test listener unavailable");
    const base = await start(data);
    const save = async (url: string) =>
      await page.request.put(base + "/api/v1/settings/connection", {
        headers: { "X-YarnPilot": "1" },
        data: { name: "实验连接", url },
      });
    expect((await save("http://127.0.0.1:" + addr.port)).ok()).toBeTruthy();
    await page.goto(base + "/?source=live#overview");
    const stamp = page.locator(".timestamp");
    await expect(page.locator(".sample-note")).toContainText("RUNNING");
    const plot = page.locator("#plot");
    await plot.focus();
    const first = await plot.getAttribute("aria-valuetext");
    await expect(plot).toHaveAttribute("aria-valuemax", "1", { timeout: 8500 });
    await expect(plot).toHaveAttribute("aria-valuenow", "0");
    expect(await plot.getAttribute("aria-valuetext")).toEqual(first);
    await plot.press("ArrowRight");
    expect(await plot.getAttribute("aria-valuetext")).not.toEqual(first);
    const last = await stamp.getAttribute("datetime");
    dropped = true;
    const alert = page.getByRole("alert");
    for (const expected of ["1/3", "2/3", "连续 3 次"]) {
      await expect(alert).toContainText(expected, { timeout: 8500 });
      await expect(stamp).toHaveAttribute("datetime", last!);
      await expect(page.locator(".monitor-readout .signal")).toHaveText(
        expected === "连续 3 次" ? "数据已过期" : "采样中断",
      );
      await expect(page.locator(".cluster")).toContainText("上次采样");
    }
    dropped = false;
    await expect(alert).toHaveCount(0, { timeout: 8500 });
    await expect(stamp).not.toHaveAttribute("datetime", last!);
    await expect(page.locator(".monitor-readout .signal")).toHaveText(
      "监控正常",
    );
    await page.locator(".legend button").click();
    await expect(page.locator("dialog")).toContainText("采集中断时段");
    await page.keyboard.press("Escape");
    await page.locator("main .app").first().click();
    await expect(page.locator("dialog")).toContainText("application_12345678");
    const replacement = await save(base);
    expect((await replacement.json()).check.status).toBe("HTTP_ERROR");
    await expect(alert).toContainText("连接已变更", { timeout: 8500 });
    await expect(page.locator("dialog")).toBeHidden();
    await expect(page.locator(".metrics,.live-meta")).toHaveCount(0);
    await page.getByRole("button", { name: "刷新页面" }).click();
    await expect(alert).toContainText("服务返回异常");
    await expect(page.locator("main")).not.toContainText("12345678");
    expect(errors).toEqual([]);
  } finally {
    await stop();
    rm.close();
    await removeTestDir(data, { recursive: true, force: true });
  }
});

test("模拟两条运行记录，核对筛选、空结果、失效链接和停止确认", async ({
  page,
}) => {
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-history-"));
  const profile = { id: "fixture", name: "模拟连接", url: "http://rm.invalid" };
  const binding = {
    profile: profile.id,
    target: { mode: "local" },
    actor: "pilot",
    cluster: "123",
    url: profile.url,
  };
  const sample = (name: string, id: string, app: string) => ({
    plan: {
      id,
      draft: { name, template: "wordcount", queue: "default" },
      data: { id, name: name + ".txt", version: 1, rows: 2, sha: "fixture" },
      output: "/sample",
      binding,
    },
    state: "RUNNING",
    submitted: "2026-01-01T00:00:00Z",
    ended: null,
    stopping: false,
    log: "",
    issue: "",
    output: [],
    apps: [
      {
        id: app,
        state: "RUNNING",
        progress: 50,
        started: 1,
        finished: 0,
        result: "",
      },
    ],
  });
  const runs = [
    sample("第一项", "a".repeat(32), "application_123_0001"),
    sample("第二项", "b".repeat(32), "application_123_0002"),
  ];
  const writes: string[] = [];
  try {
    const base = await start(data);
    await page.route("**/api/v1/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() !== "GET") writes.push(path);
      if (path.endsWith("/settings"))
        return route.fulfill({
          json: {
            connection: profile,
            check: null,
            preferences: { language: "zh", theme: "light" },
          },
        });
      if (path.endsWith("/work/client"))
        return route.fulfill({ json: binding });
      if (path.endsWith("/work/runs")) return route.fulfill({ json: runs });
      return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
    });
    await page.goto(base + "/?source=live&run=missing#runs");
    const list = page.locator(".live-work .studio-list");
    const detail = page.locator(".live-work section").last();
    const search = page.getByRole("searchbox");
    await expect(detail).toContainText("找不到这条运行记录");
    await expect(page).toHaveURL(/run=missing#runs$/);
    await expect(detail.locator(".run-source")).toHaveCount(0);
    await page.getByRole("button", { name: "查看全部运行" }).click();
    await expect(detail.locator("h2")).toHaveText("第一项");
    await detail.getByRole("button", { name: "停止作业" }).click();
    await expect(detail).toContainText("确认停止关联应用");
    await expect(
      detail.getByRole("button", { name: "取消", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(
      detail.getByRole("button", { name: "停止作业" }),
    ).toBeFocused();
    await detail.getByRole("button", { name: "停止作业" }).click();
    await search.fill("application_123_0002");
    await expect(list.locator("button[aria-pressed=true]")).toContainText(
      "第二项",
    );
    await expect(detail.locator("h2")).toHaveText("第二项");
    await expect(detail).not.toContainText("确认停止关联应用");
    await expect(page).toHaveURL(
      new RegExp("run=" + runs[1].plan.id + "#runs$"),
    );
    await search.fill("无此应用");
    await expect(detail).toContainText("没有匹配的记录");
    await expect(detail.locator(".run-source")).toHaveCount(0);
    await expect(page).not.toHaveURL(/run=/);
    await detail.getByRole("button", { name: "重置全部筛选" }).click();
    await expect(detail.locator("h2")).toHaveText("第二项");
    await page.reload();
    await expect(detail.locator("h2")).toHaveText("第二项");
    Object.assign(runs[1], {
      state: "FAILED",
      ended: "2026-01-01T00:00:12Z",
      issue: "CLIENT_FAILED",
      apps: [],
      log: "token=PRIVATE_SAMPLE\nYP_ERROR INPUT_MISSING",
    });
    await page.reload();
    const diagnosis = detail.getByRole("complementary", { name: "本地诊断" });
    const failedOnly = page.getByRole("button", { name: /仅失败/ });
    await failedOnly.click();
    await expect(list.getByRole("button")).toHaveCount(1);
    await expect(list).toContainText("第二项");
    await search.fill("第一项");
    await expect(detail).toContainText("没有匹配的记录");
    await detail.getByRole("button", { name: "重置全部筛选" }).click();
    await expect(failedOnly).toHaveAttribute("aria-pressed", "false");
    await expect(list.getByRole("button")).toHaveCount(2);
    await expect(diagnosis).toContainText("找不到输入文件");
    await diagnosis.getByText(/第 2 行/).click();
    await expect(
      diagnosis.getByText("INPUT_MISSING", { exact: true }),
    ).toBeVisible();
    await expect(diagnosis).not.toContainText("PRIVATE_SAMPLE");
    await list.getByRole("button", { name: /第一项/ }).click();
    await expect(diagnosis).toHaveCount(0);
    expect(writes).toEqual([]);
  } finally {
    await stop();
    await removeTestDir(data, { recursive: true, force: true });
  }
});

test("双轮实验先核对后提交，重复刷新不重启，停止后无加速比", async ({
  page,
}) => {
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-experiments-"));
  const profile = { id: "fixture", name: "测试连接", url: "http://rm.invalid" };
  const binding = {
    profile: profile.id,
    checked: "2026-01-01T00:00:00Z",
    target: { mode: "local", root: "/test" },
    actor: "pilot",
    cluster: "123",
    url: profile.url,
  };
  const inputs = ["words", "search", "logs", "orders"].map((kind) => ({
    kind,
    id: kind,
    name: kind + ".txt",
    version: 1,
    sha: "f".repeat(64),
    rows: 8,
  }));
  const writes: string[] = [];
  let record: Record<string, unknown> | undefined;
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  try {
    const base = await start(data);
    await page.route("**/api/v1/**", (route) => {
      const req = route.request(),
        path = new URL(req.url()).pathname;
      const reply = (json: unknown) => route.fulfill({ json });
      if (req.method() !== "GET") writes.push(path.split("/").at(-1)!);
      if (path.endsWith("/settings"))
        return reply({
          connection: profile,
          check: null,
          preferences: { language: "zh", theme: "light" },
        });
      if (path.endsWith("/work/client")) return reply(binding);
      if (path.endsWith("/work/data")) return reply(inputs);
      if (path.endsWith("/experiments")) return reply(record ? [record] : []);
      if (path.endsWith("/plans")) {
        const id = req.headers()["idempotency-key"];
        expect(id).toMatch(/^[a-f0-9]{32}$/);
        expect(req.headers()["x-yarnpilot-client"]).toEqual(binding.checked);
        const spec = req.postDataJSON();
        const tasks = spec.tasks.map(
          ({ template, input }: { template: string; input: string }) => ({
            template,
            file: input + ".txt",
            version: 1,
            sha: "fixture",
            rows: 8,
            apps: [],
            state: "PENDING",
            submitted: null,
            ended: null,
            runId: null,
          }),
        );
        record = {
          ...binding,
          id,
          spec,
          created: binding.checked,
          started: null,
          ended: null,
          state: "READY",
          mode: "local",
          root: "/test",
          used: 0,
          rounds: Array.from({ length: spec.repeats * 2 }, (_, i) => ({
            limit: i % 2 ? spec.limit : 1,
            load: null,
            onTime: null,
            start: null,
            end: null,
            elapsedMs: null,
            criticalMs: null,
            tasks,
          })),
          speedup: null,
          reduction: null,
        };
        return reply(record);
      }
      if (path.endsWith("/start"))
        return reply(
          (record = { ...record, started: binding.checked, state: "RUNNING" }),
        );
      if (path.endsWith("/stop"))
        return reply(
          (record = { ...record, ended: binding.checked, state: "CANCELLED" }),
        );
      return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
    });
    await page.goto(base + "/?source=live#experiments");
    await button("新建实验").click();
    await expect(page.getByLabel("实验名称")).toHaveValue("");
    await page.getByLabel("实验名称").fill("对照计划");
    await expect(page.locator(".exp-line")).toHaveCount(2);
    await expect(page.locator(".plan-total")).toContainText("计划运行 4 次作业");
    await expect(page.locator(".plan-parallel")).toHaveCount(0);
    await page.getByRole("checkbox", { name: "访问日志分析" }).check();
    await page.getByRole("checkbox", { name: "每日订单汇总" }).check();
    await expect(page.locator(".exp-line")).toHaveCount(4);
    await button("4 项").click();
    await expect(page.locator(".plan-rounds")).toContainText("最多同时提交 4 项");
    await button("重点关注 每日订单汇总").click();
    await page.getByRole("checkbox", { name: "访问日志分析" }).uncheck();
    await expect(button("3 项")).toHaveAttribute("aria-pressed", "true");
    await button("上移 每日订单汇总").click();
    await expect(page.locator(".exp-line").nth(1)).toContainText(
      "每日订单汇总",
    );
    await expect(page.locator(".plan-focus")).toContainText("每日订单汇总");
    const controls = page.locator(".exp-limits");
    await expect(controls.getByRole("combobox")).toHaveAttribute("value", "1");
    await expect(controls.locator("input").first()).toHaveValue("6");
    await chooseOption(controls.getByRole("combobox"), "3");
    await expect(controls.locator("input").first()).toHaveValue("18");
    await controls.locator("summary").click();
    await controls.locator("input").first().fill("6");
    await controls.locator("input").last().fill("35");
    await expect(page.locator(".exp-budget")).toContainText("上限低于计划次数");
    let slots: number | null = 4;
    await page.route("**/experiments/*/capacity", route => route.fulfill({ json: {
      queueMB: slots === null ? null : slots*512, requestMB: 512, slots,
      inputs: [{template:"keywords",rows:8,skipped:0,units:24,cents:0}],
    }}));
    await button("保存并核对").click();
    await expect(button("确认启动 · 最多运行 6 次作业")).toBeEnabled();
    const capacity = page.locator(".exp-capacity");
    const inputsSummary = capacity.locator(".exp-input-check summary");
    await expect(inputsSummary).toBeVisible();
    expect((await capacity.innerText()).trim()).toEqual("输入核对");
    await expect(page.locator(".experiment-context code:visible")).toHaveCount(0);
    await inputsSummary.click();
    expect(await capacity.innerText()).toContain("词数 24");
    slots = null;
    await page.reload();
    await expect(inputsSummary).toBeVisible();
    expect((await capacity.innerText()).trim()).toEqual("输入核对");
    await page.locator(".experiment-context summary").click();
    expect(await page.locator(".experiment-context").innerText()).toContain("未估算并发容量");
    slots = 1;
    await page.reload();
    await expect(capacity).toContainText("部分作业可能需要排队");
    expect(await capacity.innerText()).not.toMatch(/AM|512 MB/);
    await capacity.getByText("查看原因").click();
    expect(await capacity.innerText()).toContain("512 MB");
    await expect(page.locator(".exp-budget")).toContainText("计划 18 次作业");
    expect(writes).toEqual(["plans"]);
    await page.reload();
    await button("确认启动 · 最多运行 6 次作业").click();
    await expect(
      page.getByRole("progressbar", { name: "实验进度" }),
    ).toHaveAttribute("max", "18");
    await expect(page.locator(".experiment-progress")).toContainText(
      "停止实验",
    );
    await expect(page.locator(".exp-metrics")).toHaveCount(0);
    await expect(page.locator(".exp-pairs button")).toHaveCount(3);
    await page.locator(".exp-pairs button").last().click();
    await expect(page.locator(".exp-pairs button").last()).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".exp-bar")).toHaveCount(6);
    await page.locator(".exp-load summary").click();
    await expect(page.locator(".exp-load tbody tr")).toHaveCount(6);
    await button("停止实验").click();
    await button("返回").click();
    await page.reload();
    await button("停止实验").click();
    expect(writes).toEqual(["plans", "start"]);
    await button("确认停止").click();
    await expect(page.locator(".experiments .badge")).toHaveText("已取消");
    await expect(page.locator(".exp-metrics strong").nth(2)).toHaveText("—");
    await button("按此方案新建").click();
    await expect(page.getByLabel("实验名称")).toHaveValue("");
    await expect(page.locator(".exp-line")).toHaveCount(3);
    await expect(button("重点关注 每日订单汇总")).toHaveAttribute("aria-pressed", "true");
    await expect(controls.getByRole("combobox")).toHaveAttribute("value", "3");
    await expect(controls.locator("input").first()).toHaveValue("6");
    await expect(controls.locator("input").last()).toHaveValue("35");
    await page.goto(base + "/?source=live&experiment=missing#experiments");
    await expect(page.locator(".experiments")).toContainText("找不到此实验");
    expect(writes).toEqual(["plans", "start", "stop"]);
  } finally {
    await stop();
    await removeTestDir(data, { recursive: true, force: true });
  }
});

test("HBase 检查与启用分开，按键回读不使用本机记录兜底", async ({ page }) => {
  const folder = await mkdtemp(join(tmpdir(), "yarnpilot-hbase-"));
  const profile = { id: "profile", name: "测试", url: "http://rm.invalid" };
  const client = {
    profile: profile.id,
    actor: "test",
    target: { mode: "local", root: "/work" },
    fs: "hdfs://test",
    url: profile.url,
    info: { readable: "yes", writable: "yes" },
    ready: true,
    cluster: "123",
    checked: "2026-01-01T00:00:00Z",
  };
  const gateway = "http://gateway.invalid";
  const probe = {
    version: "2.5",
    jobs: "cf_job_metrics_123",
    samples: "cf_resource_samples_123",
    jobsReady: false,
    samplesReady: false,
  };
  const config = {
    url: gateway,
    scope: "scope",
    cluster: "123",
    version: "2.5",
    paused: false,
  };
  const key = "MR#20260101T000000000Z#application_123_0001";
  const row = {
    key,
    version: 42,
    cells: {
      "meta:app_id": "application_123_0001",
      "meta:submitted_ms": "42",
      "result:final_status": "SUCCEEDED",
    },
  };
  let enabled = false,
    missing = false;
  const writes: string[] = [];
  try {
    const base = await start(folder);
    await page.route("**/api/v1/**", (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        p = url.pathname;
      const reply = (json: unknown) => route.fulfill({ json });
      if (p.endsWith("/settings"))
        return reply({
          connection: profile,
          check: null,
          preferences: { language: "zh", theme: "light" },
        });
      if (p.endsWith("/work/client")) return reply(client);
      if (p.endsWith("/work/hbase"))
        return reply({
          config: enabled ? config : null,
          sources: [
            { id: "one", name: "示例实验", experiment: true, ended: 100 },
            { id: "two", name: "旧作业", experiment: false, ended: 90 },
          ],
          tickets: [
            {
              id: "one",
              state: "VERIFIED",
              applications: 1,
              samples: 2,
              verifiedAt: 123,
              attempts: 1,
            },
          ],
        });
      if (p.endsWith("/hbase/sources/one")) {
        expect(url.searchParams.get("scope")).toBe(config.scope);
        return missing
          ? route.fulfill({ status: 409, json: { code: "HB_MISMATCH" } })
          : reply({ rows: [row], truncated: false });
      }
      if (p.includes("/hbase/") && req.method() !== "GET") {
        writes.push(p.split("/").at(-1)!);
        expect(req.headers()["x-yarnpilot-client"]).toBe(client.checked);
        if (p.endsWith("/check")) return reply(probe);
        if (p.endsWith("/config")) {
          expect(req.postDataJSON()).toEqual({ url: gateway });
          enabled = true;
        }
        config.paused = p.endsWith("/pause");
        return reply(config);
      }
      if (p.endsWith("/hbase/applications")) {
        expect(url.searchParams.get("scope")).toBe(config.scope);
        expect(Number(url.searchParams.get("from"))).toBeLessThan(
          Number(url.searchParams.get("to")),
        );
        return reply({
          rows: url.searchParams.get("jobType") === "MR" ? [row] : [],
          truncated: false,
        });
      }
      if (p.endsWith("/hbase/application")) {
        expect(url.searchParams.get("key")).toBe(key);
        if (missing)
          return route.fulfill({
            status: 409,
            json: { code: "HB_ROW_MISSING" },
          });
        return reply({ row, verification: "MATCH" });
      }
      return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
    });
    await page.goto(base + "/#settings");
    await page.getByRole("button", { name: "HBase 同步设置", exact:true }).click();
    await expect(page.locator(".hb-connect")).toBeVisible();
    await page.reload();
    await expect(page.locator(".hb-connect")).toBeVisible();
    expect(writes).toEqual([]);
    await page.goto(base + "/?source=live#metrics");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await expect(page.getByLabel("网关地址")).toHaveCount(0);
    await button("前往同步设置").click();
    await expect(page).toHaveURL(/storage=hbase#settings/);
    const gatewayInput = page.getByLabel("网关地址");
    await expect(button("检查连接")).toBeDisabled();
    await expect(page.locator(".hb-connect")).not.toContainText("待创建");
    for (const invalid of [
      "https://gateway.invalid/path",
      "gateway.invalid",
      "http://gateway.invalid:0",
      "https://gateway.invalid?x=1",
      "https://test@gateway.invalid",
      "https://gateway.invalid#foo",
    ]) {
      await gatewayInput.fill(invalid);
      await expect(button("检查连接")).toBeDisabled();
    }
    await gatewayInput.fill(gateway);
    expect(writes).toEqual([]);
    await button("检查连接").click();
    await expect(page.getByText(probe.jobs)).toBeVisible();
    await expect(page.locator(".hb-probe")).toContainText(
      "确认启用后会创建缺少的专用表",
    );
    expect(writes).toEqual(["check"]);
    await gatewayInput.fill("https://other.invalid");
    await expect(button("确认启用同步")).toHaveCount(0);
    await gatewayInput.fill(gateway);
    await gatewayInput.press("Enter");
    await expect(page.locator(".hb-probe")).toBeVisible();
    expect(writes).toEqual(["check", "check"]);
    await button("确认启用同步").click();
    await button("查看历史指标").click();
    await expect(button("暂停同步")).toHaveCount(0);
    await button("application_123_0001").click();
    await expect(page.locator(".hb-detail")).toContainText("与本地快照一致");
    missing = true;
    await button("回读核验").click();
    await expect(page.locator(".hb-detail")).toHaveCount(0);
    await expect(page.locator(".hb [role=alert]")).toContainText("没有该行");
    await chooseOption(page.locator(".hb-filters .glass-select"), "HIVE");
    await button("查询").click();
    await expect(page.locator(".hb")).toContainText("没有匹配的应用");
    await button("管理同步").click();
    await button("暂停同步").click();
    await button("恢复同步").click();
    await expect(button("暂停同步")).toBeEnabled();
    await button("查看历史指标").click();
    missing = false;
    const pick = page.locator(".hb .vertical .glass-select");
    await chooseOption(pick, "one");
    await expect(page.locator(".hb-scope")).toContainText("全部行与快照一致");
    expect(new URL(page.url()).searchParams.get("archive")).toBe("one");
    await page.reload();
    await button("application_123_0001").click();
    await expect(page.locator(".hb-key input")).not.toBeEditable();
    missing = true;
    await button("刷新本次指标").click();
    await expect(page.locator(".hb [role=alert]")).toContainText("不一致");
    await expect(page.locator(".hb-app, .hb-detail, .hb-types")).toHaveCount(0);
    await chooseOption(pick, "two");
    await expect(page.locator(".hb-scope")).toContainText("未同步");
    await expect(page.locator(".hb-key, .hb-app")).toHaveCount(0);
    await button("按时间查询").click();
    expect(new URL(page.url()).searchParams.has("archive")).toBe(false);
    await expect(page.locator(".hb-filters")).toBeVisible();
    expect(writes).toEqual(["check", "check", "config", "pause", "resume"]);
  } finally {
    await stop();
    await removeTestDir(folder, { recursive: true, force: true });
  }
});

test("实验回放与分析按轮查询，资源缺口不插值，证据不全时不比较", async ({
  page,
}) => {
  const folder = await mkdtemp(join(tmpdir(), "yarnpilot-trace-"));
  const profile = { id: "fixture", name: "模拟连接", url: "http://rm.invalid" };
  const binding = {
    profile: profile.id,
    actor: "pilot",
    target: { mode: "local" },
    cluster: "123",
    url: profile.url,
    checked: "2026-01-01T00:00:00Z",
  };
  const tasks = [
    { template: "keywords", input: "one" },
    { template: "access", input: "two" },
  ];
  const starts = [10000, 30000];
  const exp = {
    ...binding,
    id: "e",
    created: binding.checked,
    started: binding.checked,
    ended: binding.checked,
    spec: {
      name: "实验回放",
      queue: "default",
      repeats: 1,
      critical: "access",
      budget: 4,
      deadlineSeconds: null,
      limit: 2,
      tasks,
    },
    state: "SUCCEEDED",
    used: 4,
    mode: "local",
    root: "/test",
    speedup: 1,
    reduction: 0,
    comparable: true,
    loadComparison: "MATCHED",
    rounds: starts.map((start, i) => ({
      limit: i + 1,
      start,
      end: start + 12000,
      elapsedMs: 12000,
      criticalMs: 12000,
      onTime: null,
      tasks: tasks.map((t, j) => ({
        ...t,
        file: "data",
        version: 1,
        sha: "fixture",
        rows: 2,
        runId: "r" + i + j,
        submitted: start,
        ended: start + 12000,
        apps: [],
        state: "SUCCEEDED",
      })),
    })),
  };
  const writes: string[] = [];
  try {
    const base = await start(folder);
    await page.route("**/api/v1/**", (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        p = url.pathname;
      if (req.method() !== "GET") writes.push(p);
      const reply = (json: unknown) => route.fulfill({ json });
      if (p.endsWith("/settings"))
        return reply({
          connection: profile,
          check: null,
          preferences: { language: "zh", theme: "light" },
        });
      if (p.endsWith("/work/client")) return reply(binding);
      if (p.endsWith("/experiments")) return reply([exp]);
      if (p.endsWith("/work/optimizations"))
        return reply({ items: [], versions: [], activeExperiment: null });
      if (p.endsWith("/work/hbase"))
        return reply({ config: null, tickets: [], sources: [] });
      if (p.endsWith("/e/report")) {
        const stamp = (value: number) => ({ value, reason: "" });
        const pair = (value: number) => ({
          serial: stamp(value),
          parallel: stamp(value),
          savedMs: 0,
        });
        const peak = {
          memoryMB: null,
          vcores: null,
          memoryPoints: 0,
          corePoints: 0,
          reasons: ["NO_SAMPLES"],
        };
        const perJob = tasks.map((task, j) => ({
          ...task,
          critical: j === 1,
          version: 1,
          rows: 2,
          sha: "fixture",
          waitBeforeSubmit: pair(0),
          duration: pair(12000),
          delivery: pair(12000),
          observations: starts.map((_, i) => ({
            ref: "R" + (i + 1) + "-J" + (j + 1),
            issue: "",
            outputRows: 1,
            state: "SUCCEEDED",
            times: {
              waitBeforeSubmit: stamp(0),
              duration: stamp(12000),
              delivery: stamp(12000),
            },
          })),
        }));
        return reply({
          experiment: exp.id,
          formula: "v1",
          source: "history",
          missingMetrics: ["NO_SAMPLES"],
          validation: {
            comparable: true,
            verified: 4,
            planned: 4,
            reasons: [],
          },
          summary: {
            total: pair(12000),
            critical: pair(12000),
            speedup: 1,
            reduction: 0,
          },
          rounds: starts.map((_, index) => ({
            index,
            total: stamp(12000),
            critical: stamp(12000),
            resources: {
              periodMs: 2000,
              points: 0,
              gaps: 0,
              truncated: false,
              cluster: peak,
              queue: peak,
            },
          })),
          perJob,
          evidenceRefs: perJob.flatMap((job, j) =>
            job.observations.map((x, i) => ({
              ref: x.ref,
              round: i,
              runId: exp.rounds[i].tasks[j].runId,
              submittedMs: starts[i],
              endedMs: starts[i] + 12000,
              applications: [],
            })),
          ),
        });
      }
      if (p.endsWith("/e/samples")) {
        const index = Number(url.searchParams.get("round"));
        const usage = {
          memoryMB: 128,
          vcores: 2,
          running: 1,
          pending: 0,
          reason: "",
        };
        return reply({
          experiment: "e",
          round: index,
          source: "history",
          periodMs: 2000,
          reason: "",
          truncated: false,
          points: [0, 2000, 10000, 12000].map((ms) => ({
            id: String(ms),
            at: starts[index] + ms,
            received: starts[index] + ms + 20,
            cluster: usage,
            queue: { ...usage, memoryMB: 64 },
            runs: [],
            reason: "",
          })),
        });
      }
      return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
    });
    await page.goto(base + "/?source=live&experiment=e#experiments");
    const plot = page.getByRole("slider", { name: "资源读数光标" });
    const legend = page.locator(".resource-legend");
    await expect(legend).toContainText("1 处断点");
    await plot.focus();
    await plot.press("Home");
    await plot.press("ArrowRight");
    await expect(plot).toHaveAttribute("aria-valuenow", "2000");
    await expect(page.locator(".exp-lane .resource-cursor")).toHaveCount(4);
    await chooseOption(page.getByLabel("采样对象"), "queue");
    await expect(legend).toContainText("64 MB");
    await page.getByRole("button", { name: "vCores", exact: true }).click();
    await expect(legend).toContainText("2 vCores");
    await plot.scrollIntoViewIfNeeded();
    const box = await plot.boundingBox();
    if (!box) throw Error("No chart");
    await page.mouse.move(box.x + box.width / 2, box.y + 24);
    await expect(legend).toContainText("附近无采样");
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.93, box.y + 24, { steps: 4 });
    await page.mouse.up();
    await expect(legend).toContainText("有效 1/1");
    await page.getByRole("button", { name: "恢复全程" }).click();
    await expect(legend).toContainText("有效 4/4");
    await page.locator(".resource-evidence summary").first().click();
    await expect(page.locator(".resource-evidence tbody tr")).toHaveCount(4);
    await page.getByRole("button", { name: "性能分析" }).click();
    await expect(page).toHaveURL(/view=analysis#experiments/);
    await expect(page.locator(".an-headline")).toHaveText(
      "两种策略整批耗时相同",
    );
    await page.getByRole("button", { name: "提交前等待" }).click();
    await expect(page.locator(".an-comparison")).toContainText("0.000 s");
    await expect(page.locator(".an-resources")).toContainText("没有采样记录");
    await expect(page.locator(".an-resources a")).toHaveCount(0);
    const toolbar = page.locator(".exp-toolbar");
    const positions = () =>
      toolbar.evaluate((root) =>
        [
          ...root.querySelectorAll(
            ".glass-select,.exp-views button,.plan-actions button",
          ),
        ].map((b) => {
          const r = b.getBoundingClientRect();
          return [r.left, r.top + scrollY, r.width, r.height].map(Math.round);
        }),
      );
    const reference = await positions();
    await page.getByRole("button", { name: "自动优化", exact: true }).click();
    await expect(page.locator(".optimizer")).toBeVisible();
    expect(await positions()).toEqual(reference);
    await page.getByRole("button", { name: "实验回放", exact: true }).click();
    await expect(page.locator(".exp-metrics")).toBeVisible();
    expect(await positions()).toEqual(reference);
    await page.route("**/work/hbase", (r) =>
      r.fulfill({
        json: {
          config: { cluster: binding.cluster },
          sources: [{ id: "e", experiment: true }],
          tickets: [{ id: "e", state: "VERIFIED" }],
        },
      }),
    );
    await page.getByRole("button", { name: "性能分析", exact: true }).click();
    await expect(
      page.getByRole("link", { name: "核对 HBase 指标" }),
    ).toHaveAttribute("href", "?archive=e#metrics");
    await page.getByRole("button", { name: "提交前等待", exact: true }).click();
    await expect(page.locator(".an-jobs .choice-track")).toHaveAttribute(
      "data-aligned",
      "",
    );
    await page.route("**/preferences", (route) =>
      route.fulfill({ json: route.request().postDataJSON() }),
    );
    await page.getByRole("button", { name: "English", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Before submit", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "中文", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "提交前等待", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await page.locator(".an-evidence summary").click();
    await expect(page.locator(".an-evidence a").first()).toHaveAttribute(
      "href",
      "?run=r00#runs",
    );
    await page.getByRole("button", { name: "导出与复跑对照" }).click();
    for (const [label, extension] of [
      ["离线报告", "html"],
      ["作业明细", "csv"],
      ["证据快照", "json"],
    ]) {
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: new RegExp(label) }).click(),
      ]);
      expect(file.suggestedFilename()).toBe("YarnPilot-EXP." + extension);
      await expect(page.locator(".export-status")).toContainText(
        extension.toUpperCase(),
      );
      const content = await readFile(await file.path(), "utf8");
      expect(content).toContain("R2-J2");
      expect(content).not.toMatch(
        /模拟连接|http:\/\/rm\.invalid|实验回放|\/test/,
      );
      if (extension === "csv")
        expect(content.trim().split("\r\n")).toHaveLength(5);
      if (extension === "json")
        expect(JSON.parse(content).current.summary.total.savedMs).toBe(0);
      if (extension === "html") expect(content).toContain("12.000 s");
    }
    await page.route("**/e/report", (route) =>
      route.fulfill({
        json: {
          validation: {
            comparable: false,
            verified: 3,
            planned: 4,
            reasons: ["OUTPUT_MISMATCH"],
          },
          rounds: starts.map((_, index) => ({
            index,
            resources: {
              periodMs: 2000,
              points: 0,
              gaps: 0,
              truncated: false,
              cluster: { reasons: ["NO_SAMPLES"] },
              queue: { reasons: ["NO_SAMPLES"] },
            },
          })),
          perJob: [],
          evidenceRefs: [],
        },
      }),
    );
    await page.reload();
    await expect(page.locator(".an-unavailable")).toContainText(
      "输出与基准不符",
    );
    await expect(page.locator(".an-hero, .an-comparison")).toHaveCount(0);
    await page.getByRole("button", { name: "实验回放" }).click();
    await expect(page).not.toHaveURL(/view=analysis/);
    await page.locator("a.exp-bar").first().click();
    await expect(page).toHaveURL(/run=r00#runs$/);
    await page.getByRole("button", { name: /返回实验/ }).click();
    await expect(page).toHaveURL(/experiment=e#experiments$/);
    await expect(page.locator("a.exp-bar").first()).toBeVisible();

    // Inspecting a previous pair must not switch live job status to historical data.
    const live = {
      ...exp, state: "RUNNING", ended: null, spec: { ...exp.spec, repeats: 2, budget: 8 },
      rounds: [...exp.rounds, ...exp.rounds.map((r,i) => ({
        ...r, start: r.start + 40000, end: i ? null : r.end + 40000,
        tasks: r.tasks.map((t,j) => ({
          ...t, runId: "live" + i + j, submitted: r.start + 40000,
          ended: i ? null : t.ended + 40000, state: i ? "RUNNING" : t.state,
        })),
      }))],
    };
    starts.push(50000,70000);
    await page.route("**/work/experiments", route => route.fulfill({json:[live]}));
    let memory = 512;
    await page.route("**/e/samples?round=3", route => route.fulfill({json:{
      experiment: "e", round: 3, source: "live", periodMs: 2000, now: 72000,
      points: [{id:"1", at:72000, received:72000, reason:"",
        cluster: {memoryMB:memory,vcores:1}, queue: {memoryMB:memory,vcores:1},
        runs: live.rounds[3].tasks.map((t,j) => ({runId:t.runId,apps:[{
          state:j ? "ACCEPTED" : "RUNNING", memoryMB:j ? 0 : memory, vcores:j ? 0 : 1,
        }]})),
      }],
    }}));
    await page.reload();
    await expect(page.locator(".exp-live")).toContainText("512 MB");
    await page.locator(".exp-pairs button").first().click();
    memory = 768;
    await expect(page.locator(".exp-live")).toContainText("768 MB");
    await expect(page.locator(".exp-pairs button").first()).toHaveAttribute("aria-pressed","true");
    expect(writes).toEqual([]);
  } finally {
    await stop();
    await removeTestDir(folder, { recursive: true, force: true });
  }
});

const baseJar = process.env.YARNPILOT_BASE_JAR;
if (baseJar) {
  test("从 v0.1.0 升级、回退并再次升级，保留设置和独立作业库", async ({
    request,
  }) => {
    test.setTimeout(85000);
    const data = await mkdtemp(join(tmpdir(), "yarnpilot-upgrade-"));
    const rm = createServer((req, res) => {
      if (req.method !== "GET" || req.url !== "/ws/v1/cluster/info") {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ clusterInfo: { id: 1700000002000 } }));
    });
    try {
      rm.listen(0, "127.0.0.1");
      await once(rm, "listening");
      const address = rm.address();
      if (!address || typeof address === "string")
        throw Error("Test listener unavailable");
      const headers = { "X-YarnPilot": "1" };
      const profile = {
        name: "升级演示",
        url: "http://127.0.0.1:" + address.port,
      };
      const preferences = { theme: "dark", language: "en" };
      const old = await start(data, baseJar);
      const saved = await request.put(old + "/api/v1/settings/connection", {
        headers,
        data: profile,
      });
      expect(saved.status()).toBe(200);
      const { connection } = await saved.json();
      expect(connection).toMatchObject(profile);
      const prefs = await request.put(old + "/api/v1/settings/preferences", {
        headers,
        data: preferences,
      });
      expect(prefs.status()).toBe(200);
      const verifySettings = async (url: string) => {
        const current = await request.get(url + "/api/v1/settings");
        expect(await current.json()).toMatchObject({
          connection,
          preferences,
          check: { status: "READABLE" },
        });
      };
      const runs = (url: string) => request.get(url + "/api/v1/work/runs");
      await verifySettings(old);
      expect((await runs(old)).status()).toBe(404);
      await stop();
      const upgraded = await start(data);
      await verifySettings(upgraded);
      expect(await (await runs(upgraded)).json()).toEqual([]);
      await stop();
      const work = join(data, "work.sqlite");
      const before = await readFile(work);
      expect(before.length).toBeGreaterThan(0);
      const fallback = await start(data, baseJar);
      await verifySettings(fallback);
      expect((await runs(fallback)).status()).toBe(404);
      await stop();
      expect((await readFile(work)).equals(before)).toBe(true);
      const restored = await start(data);
      await verifySettings(restored);
      expect(await (await runs(restored)).json()).toEqual([]);
    } finally {
      await stop();
      rm.close();
      await removeTestDir(data, { recursive: true, force: true });
    }
  });
}
