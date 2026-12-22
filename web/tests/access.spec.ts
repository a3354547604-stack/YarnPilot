import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { entry, reading, serveMonitor } from "./monitor-fixture";
import { chooseOption } from "./choose";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const noClient = (page: Page) =>
  page.route("**/work/client", (r) =>
    r.fulfill({ contentType: "application/json", body: "null" }),
  );
test.beforeEach(async ({ page }) => {
  await serveMonitor(page, resolve("dist/index.html"));
});

const routes = [
  "overview",
  "jobs",
  "runs",
  "experiments",
  "applications",
  "data",
  "nodes",
  "queues",
  "metrics",
  "settings",
];
for (const theme of ["tide", "alpine"]) {
  test("所有页面的标题、集群入口和导航栏对齐 · " + theme, async ({ page }) => {
    test.setTimeout(90000);
    await page.addInitScript(
      (theme) => localStorage.setItem("yarnpilot.workspace.v1", theme),
      theme,
    );
    const snapshot = reading();
    snapshot.profile = {
      ...snapshot.profile,
      name: "生产集群 Hadoop YARN 测试环境 ".repeat(2),
    };
    let language = "zh";
    await page.route("**/api/v1/settings", (r) =>
      r.fulfill({
        json: {
          connection: snapshot.profile,
          preferences: {
            language,
            theme: language === "zh" ? "light" : "dark",
          },
          check: null,
        },
      }),
    );
    await page.route("**/clusters/test/overview", (r) =>
      r.fulfill({ json: snapshot }),
    );
    for (language of ["zh", "en"]) {
      await page.goto(entry + "?lang=" + language + "#overview");
      await page.locator(".monitor-readout .signal").waitFor();
      await expect(page.locator("html")).toHaveAttribute(
        "lang",
        language === "zh" ? "zh-CN" : "en",
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 824],
        [980, 820],
        [1024, 768],
        [1366, 824],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height });
        let expected: number[][] | undefined;
        const tracks: Record<string, number[]> = {};
        for (const route of routes) {
          const info = language + " " + width + "x" + height + " #" + route;
          const state = await page.evaluate(async (route) => {
            location.hash = route;
            const frame = () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => resolve()),
              );
            for (
              let n = 0;
              n < 30 && document.querySelector("main")?.dataset.page !== route;
              n++
            )
              await frame();
            await frame();
            const box = (s: string) =>
              document.querySelector(s)?.getBoundingClientRect();
            const rect = (s: string) => {
              const r = box(s)!;
              return [r.x, r.y, r.width, r.height];
            };
            const title = rect("h1");
            const tab = box(".sub-pages");
            const overview = box(".heading-copy");
            const last = box(".heading .timestamp")?.width
              ? box(".heading .timestamp")
              : box(".monitor-readout .signal");
            const lastRight =
              last?.right ?? box(".source-details summary")!.right;
            const clipped = [
              ...document.querySelectorAll(
                "header nav button, .sub-pages button",
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 1)
              .map((el) => el.textContent);
            return {
              route: document.querySelector("main")?.dataset.page,
              controls: [
                rect("header nav"),
                rect("header .actions"),
                [title[0], title[1], title[3]],
                rect(".source-details summary"),
              ],
              track: tab ? rect(".sub-pages") : null,
              overflow:
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
              excess:
                document.documentElement.scrollWidth >
                document.documentElement.clientWidth
                  ? Array.from(document.querySelectorAll("body *"))
                      .filter(
                        (e) => e.getBoundingClientRect().right > innerWidth + 1,
                      )
                      .map((e) => [
                        e.tagName,
                        e.getAttribute("class"),
                        e.getBoundingClientRect().width,
                        e.getBoundingClientRect().x,
                      ])
                      .slice(0, 15)
                  : [],
              overlap:
                !!tab && tab.top < overview!.bottom && lastRight + 5 > tab.left,
              clipped,
            };
          }, route);
          expect(state.route, info).toBe(route);
          expected ??= state.controls;
          expect(state.controls, info).toEqual(expected);
          expect(
            state.overflow,
            info + JSON.stringify(state.excess),
          ).toBeLessThanOrEqual(0);
          expect(state.overlap, info).toBe(false);
          expect(state.clipped, info).toEqual([]);
          if (state.track) {
            const group = ["nodes", "queues", "metrics"].includes(route)
              ? "resources"
              : "jobs";
            tracks[group] ??= state.track;
            expect(state.track, info).toEqual(tracks[group]);
          }
        }
        expect(Object.keys(tracks)).toHaveLength(2);
      }
    }
  });
}

function workCalls(page: Page) {
  const calls: string[] = [];
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (pathname.startsWith("/api/v1/work/"))
      calls.push(r.method() + " " + pathname.slice("/api/v1/work/".length));
  });
  return calls;
}
function client() {
  return {
    profile: "test",
    cluster: "12345678",
    url: "http://rm.invalid",
    checked: new Date().toISOString(),
    actor: "worker",
    ready: true,
    fs: "hdfs://test",
    target: {
      mode: "local",
      root: "/work/inputs",
      manager: "http://rm.invalid",
      host: "",
      port: 0,
      user: "",
      key: "",
    },
    info: {
      java: "21",
      hadoop: "3",
      hdfs: "yes",
      writable: "yes",
      readable: "yes",
    },
  };
}
test("未配置时可浏览五种模板、历史和队列，不探测文件、HBase 或执行环境", async ({
  page,
}) => {
  await noClient(page);
  const calls = workCalls(page);
  await page.goto(entry + "#overview");
  await button(page, "作业中心").click();
  await expect(page.locator("main")).toHaveAttribute(
    "data-page",
    "applications",
  );
  await expect(page.locator(".sub-pages button")).toHaveCount(4);
  await expect(page.locator(".job-access")).toHaveCount(0);
  await button(page, "作业模板").click();
  const items = page.locator(".studio-list button");
  await expect(items).toHaveCount(5);
  for (const [i, title] of [
    "单词",
    "搜索词",
    "状态码",
    "商品品类",
    "日期",
  ].entries()) {
    await items.nth(i).click();
    await expect(page.locator(".template-preview")).toContainText(title);
  }
  await expect(page.locator(".template-preview")).toContainText("Hive CLI");
  await expect(button(page, "核对作业")).toHaveCount(0);
  await button(page, "运行记录").click();
  await expect(page.locator(".view-content")).toContainText("暂无运行记录");
  await expect(button(page, "新建作业")).toHaveCount(0);
  await button(page, "性能实验").click();
  await expect(page.locator(".view-content")).toContainText("暂无实验记录");
  await expect(button(page, "新建实验")).toHaveCount(0);
  await button(page, "资源监控").click();
  await button(page, "队列监控").click();
  await expect(page.locator(".monitor-readout .signal")).toHaveText("监控正常");
  await button(page, "HBase 指标").click();
  await expect(page.locator(".client-needed")).toContainText("HBase REST");
  await button(page, "作业中心").click();
  await expect(page.locator("main")).toHaveAttribute(
    "data-page",
    "experiments",
  );
  await button(page, "设置").click();
  await expect(page.locator(".work-client .badge")).toHaveText("未配置");
  await expect(
    page.locator(".work-client form, .work-client .capabilities"),
  ).toHaveCount(0);
  expect(calls).toEqual(
    expect.arrayContaining(["GET client", "GET runs", "GET experiments"]),
  );
  expect(
    calls.filter(
      (x) => !["GET client", "GET runs", "GET experiments"].includes(x),
    ),
  ).toEqual([]);
});
test("从模板去设置，环境检查不写入，启用后回到原模板", async ({ page }) => {
  const calls = workCalls(page);
  await page.route("**/work/client", (r) => {
    if (r.request().method() === "GET")
      return r.fulfill({ contentType: "application/json", body: "null" });
    expect(r.request().method()).toBe("PUT");
    expect(r.request().headers()["x-yarnpilot-profile"]).toBe("test");
    expect(r.request().headers()["x-yarnpilot-cluster"]).toBe("12345678");
    expect(r.request().headers()["x-yarnpilot-client"]).toBeUndefined();
    return r.fulfill({
      json: { ...client(), target: r.request().postDataJSON() },
    });
  });
  await page.route("**/work/client/check", (r) =>
    r.fulfill({ json: { ...client(), target: r.request().postDataJSON() } }),
  );
  await page.goto(entry + "#jobs");
  await page.locator(".studio-list button").nth(2).click();
  await button(page, "配置作业客户端").click();
  const form = page.locator(".work-client form");
  await expect(form).toBeVisible();
  await button(page, "环境检查").click();
  expect(calls).toEqual(["GET client"]);
  await chooseOption(form.locator(".glass-select"), "local");
  await expect(form.locator('input[name="host"]')).toHaveCount(0);
  await form.locator('input[name="root"]').fill("/work/inputs");
  await form.locator('input[name="manager"]').press("Enter");
  await expect(button(page, "确认启用")).toBeVisible();
  await expect(page.locator(".work-client .badge")).toHaveText("待确认启用");
  await expect(
    page.locator(".capabilities [data-pass=true]"),
  ).not.toContainText(["待启用"]);
  expect(calls).toEqual(["GET client", "POST client/check"]);
  await form.locator('input[name="root"]').fill("/work/other");
  await expect(button(page, "确认启用")).toHaveCount(0);
  await button(page, "检查并启用").click();
  await expect(page.locator(".work-client .badge")).toHaveText("已配置");
  await button(page, "返回作业模板").click();
  await expect(page).toHaveURL(entry + "#jobs");
  await expect(page.getByLabel("作业名称")).toHaveValue("访问日志分析");
  expect(calls.filter((x) => !x.startsWith("GET"))).toEqual([
    "POST client/check",
    "PUT client",
  ]);
});
test("一次重查不保存、不清草稿。取消编辑和失败的停用都保留原客户端", async ({
  page,
}) => {
  const calls = workCalls(page);
  await page.route("**/work/client/check", (r) =>
    r.fulfill({ json: { ...client(), target: r.request().postDataJSON() } }),
  );
  await page.route("**/work/client", (r) =>
    r.request().method() === "DELETE"
      ? r.fulfill({ status: 409, json: { code: "RUN_ACTIVE" } })
      : r.fallback(),
  );
  await page.goto(entry + "#jobs");
  await page.getByLabel("作业名称").fill("保留我的草稿");
  await button(page, "设置").click();
  await button(page, "重新检查").click();
  await expect(page.locator(".work-client")).toContainText(
    "当前配置可继续使用",
  );
  await expect(button(page, "确认启用")).toHaveCount(0);
  await button(page, "编辑配置").click();
  await page.locator('.work-client input[name="root"]').fill("/other/path");
  await button(page, "取消编辑").click();
  await expect(page.locator(".client-summary")).toContainText(
    "hdfs://test/work",
  );
  await button(page, "编辑配置").click();
  await expect(page.locator('.work-client input[name="root"]')).toHaveValue(
    "/work",
  );
  await button(page, "停用作业客户端").click();
  await expect(button(page, "检查并启用")).toBeDisabled();
  await button(page, "确认停用").click();
  await expect(page.locator(".work-client [role=alert]")).toContainText(
    "仍有作业",
  );
  await button(page, "取消").click();
  await button(page, "取消编辑").click();
  await expect(page.locator(".work-client .badge")).toHaveText("已配置");
  await button(page, "作业中心").click();
  await expect(page.getByLabel("作业名称")).toHaveValue("保留我的草稿");
  expect(calls.filter((x) => !x.startsWith("GET"))).toEqual([
    "POST client/check",
    "DELETE client",
  ]);
});
test("监控采样覆盖旧失败提示，集群变化时核对新 ID，拒绝使用旧版本覆盖配置", async ({
  page,
}) => {
  const calls = workCalls(page);
  const snap = { ...reading(), clusterId: "87654321" };
  await page.route("**/clusters/test/overview", (r) =>
    r.fulfill({ json: snap }),
  );
  await page.route("**/api/v1/settings", (r) =>
    r.fulfill({
      json: {
        connection: snap.profile,
        preferences: { language: "zh", theme: "light" },
        check: {
          status: "UNREACHABLE",
          checkedAt: "2026-01-02T00:00:00Z",
          clusterId: null,
          httpStatus: null,
        },
      },
    }),
  );
  await page.route("**/work/client/check", (r) =>
    r.fulfill({ json: { ...client(), cluster: snap.clusterId } }),
  );
  await page.route("**/work/client", (r) => {
    if (r.request().method() === "GET") return r.fallback();
    expect(r.request().headers()["x-yarnpilot-client"]).toBe(
      "2026-01-01T00:00:00Z",
    );
    expect(r.request().headers()["x-yarnpilot-cluster"]).toBe(snap.clusterId);
    return r.fulfill({ status: 409, json: { code: "SOURCE_CHANGED" } });
  });
  await page.goto(entry + "#data");
  await expect(page.locator(".warning")).toContainText("集群 ID 已变化");
  await button(page, "设置").click();
  await expect(page.locator(".connection .readable")).toContainText("最近采样");
  await expect(page.locator(".work-client .badge")).toHaveText("需要重新检查");
  await expect(
    page.locator(".work-client .capabilities [data-pass=true]"),
  ).toHaveCount(1);
  await button(page, "数据管理").click();
  await button(page, "重新检查客户端").click();
  await expect(page.locator(".work-client .badge")).toHaveText("待确认启用");
  await expect(page.locator(".client-change code")).toHaveText(
    "12345678 → 87654321",
  );
  await expect(page.locator(".connection .readable")).toContainText(
    snap.clusterId,
  );
  expect(calls).toEqual(["GET client", "POST client/check"]);
  await button(page, "确认启用").click();
  await expect(page.locator(".work-client [role=alert]")).toContainText(
    "连接或客户端已变化",
  );
  await expect(button(page, "返回数据管理")).toHaveCount(0);
  await expect(page.locator(".work-client .badge")).toHaveText("需要重新检查");
  expect(calls).toEqual(["GET client", "POST client/check", "PUT client"]);
});
