import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { serveMonitor } from "./monitor-fixture";

const origin = "http://127.0.0.1:17302/";
const file = {
  name: "input.txt",
  mimeType: "text/plain",
  buffer: Buffer.from("blue blue\ngreen\n"),
};
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
async function setup(page: Page) {
  await serveMonitor(page, resolve("dist/index.html"), origin);
  const files: {
    id: string;
    kind: string;
    name: string;
    version: number;
    rows: number;
    sha: string;
  }[] = [];
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST")
      writes.push(new URL(req.url()).pathname.split("/").at(-1)!);
  });
  await page.route("**/api/v1/work/data**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      return route.fulfill({
        json: url.pathname.endsWith("/data")
          ? files
          : {
              text: "blue blue",
              path: "/input",
              sha: "abc",
              permission: "rw-",
            },
      });
    }
    expect(req.headers()["x-yarnpilot-client"]).toBe("2026-01-01T00:00:00Z");
    const { kind, name } = req.postDataJSON();
    const saved = {
      id: "id" + files.length,
      name: name ?? kind,
      kind,
      version: files.length + 1,
      rows: 2,
      sha: "abc",
    };
    files.unshift(saved);
    return route.fulfill({ json: saved });
  });
  return { files, writes };
}

test("读取失败、仅监控和客户端已启用分别引导，不会自动写入", async ({
  page,
}) => {
  const { writes } = await setup(page);
  let retry = false;
  await page.route("**/work/client", (route) =>
    retry
      ? route.fulfill({ body: "null", contentType: "application/json" })
      : route.fulfill({ status: 503, json: { code: "UNREACHABLE" } }),
  );
  await page.goto(origin + "#data");
  await expect(page.locator("main")).toContainText("读取客户端失败");
  retry = true;
  await button(page, "重新读取客户端").click();
  await button(page, "配置作业客户端").click();
  await expect(button(page, "监控与作业管理")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(button(page, "检查并启用")).toBeVisible();
  await button(page, "作业中心").click();
  await expect(page.locator(".job-access")).toContainText("当前仅监控");
  expect(writes).toEqual([]);
});

test("重新启用客户端后丢弃旧作业和实验草稿", async ({ page }) => {
  const { writes } = await setup(page);
  await page.route("**/work/client", (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    return route.fulfill({
      json: {
        profile: "test",
        checked: "2026-01-02T00:00:00Z",
        ready: true,
        actor: "worker",
        target: route.request().postDataJSON(),
        info: {},
        cluster: "12345678",
      },
    });
  });
  await page.goto(origin + "#jobs");
  await page.getByLabel("作业名称").fill("旧客户端");
  await button(page, "性能实验").click();
  await button(page, "新建实验").click();
  await page.getByLabel("实验名称").fill("待重新确认");
  await button(page, "设置").click();
  await page.locator('.work-client input[name="root"]').fill("/new");
  const response = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().endsWith("/work/client"),
  );
  await button(page, "检查并启用").click();
  await response;
  await expect(page.locator('.capabilities a[href="#jobs"]')).toBeVisible();
  await button(page, "作业中心").click();
  await expect(page.getByLabel("作业名称")).toHaveValue("通用词频统计");
  await button(page, "性能实验").click();
  await expect(button(page, "新建实验")).toBeEnabled();
  await expect(page.getByLabel("实验名称")).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("上传只写一次，保留各模板的作业名称、队列和指定版本", async ({ page }) => {
  const { files, writes } = await setup(page);
  await page.goto(origin + "#jobs");
  await page.getByLabel("作业名称").fill("我的统计");
  await page.getByLabel("队列", { exact: true }).fill("root.alpha");
  const add = button(page, "添加输入");
  await add.click();
  await expect(page.locator(".add-input")).toContainText("按空白分词");
  await expect(page.locator(".add-input details")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  expect(writes).toEqual([]);
  await add.click();
  await page.locator(".add-input input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await expect(page.locator("#job-input-version")).toHaveValue("id0");
  await page.locator(".studio-list button").nth(1).click();
  await page.getByLabel("作业名称").fill("搜索词");
  await page.locator(".studio-list button").first().click();
  await expect(page.getByLabel("作业名称")).toHaveValue("我的统计");
  await button(page, "数据管理").click();
  await page.locator("input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await expect(
    page.getByRole("status").filter({ hasText: "已写入 HDFS" }),
  ).toContainText("v2 已写入");
  await expect(button(page, "上传至 HDFS")).toBeDisabled();
  await page.locator(".run-with button").click();
  await expect(page.locator("#job-input-version")).toHaveValue("id1");
  await expect(page.getByLabel("作业名称")).toHaveValue("我的统计");
  const queue = page.getByLabel("队列", { exact: true });
  await expect(queue).toHaveValue("root.alpha");
  await queue.fill("bad queue");
  await expect(button(page, "核对作业")).toBeDisabled();
  await queue.fill("default");
  await expect(button(page, "核对作业")).toBeEnabled();
  await button(page, "数据管理").click();
  files.shift();
  await button(page, "作业中心").click();
  await expect(page.locator("main")).toContainText("原输入已不可用");
  await expect(button(page, "核对作业")).toBeDisabled();
  expect(writes).toEqual(["data", "data"]);
});

test("实验在原位补输入，切页后恢复顺序、预算与绑定版本，失效版本不自动替换", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  await page.goto(origin + "#experiments");
  await button(page, "新建实验").click();
  const save = button(page, "保存并核对");
  await expect(save).toBeDisabled();
  await page.getByLabel("实验名称").fill("对照一");
  await page.getByRole("checkbox", { name: "访问日志分析" }).uncheck();
  await expect(page.locator(".exp-line")).toHaveCount(1);
  await expect(save).toBeDisabled();
  await page.getByRole("checkbox", { name: "通用词频统计" }).check();
  await button(page, "上移 通用词频统计").click();
  await page.locator(".exp-limits select").selectOption("2");
  await page.locator(".exp-limits input").first().fill("6");
  await button(page, "添加输入 · 通用词频统计").click();
  await page.locator(".add-input input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await button(page, "添加输入 · 电商搜索热词").click();
  await page.getByText("生成实验输入", { exact: true }).click();
  await button(page, "生成并写入 HDFS").click();
  await expect(save).toBeEnabled();
  expect(files.map((x) => x.kind)).toEqual(["search", "words"]);
  await button(page, "数据管理").click();
  await button(page, "作业中心").click();
  await expect(page.getByLabel("实验名称")).toHaveValue("对照一");
  await expect(page.locator(".exp-line select").first()).toHaveValue("id0");
  await expect(page.locator(".exp-limits input").first()).toHaveValue("6");
  await expect(page.locator(".exp-budget")).toContainText("预算不足");
  await expect(save).toBeEnabled();
  await button(page, "我的作业").click();
  files[1] = { ...files[1], id: "replacement" };
  await button(page, "性能实验").click();
  await expect(page.locator(".exp-line select").first()).toHaveValue("");
  await expect(save).toBeDisabled();
  await page.locator(".exp-line select").first().selectOption("replacement");
  await expect(save).toBeEnabled();
  for (const width of [360, 390, 768, 1024, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
  }
  await button(page, "放弃草稿").click();
  await button(page, "新建实验").click();
  await expect(page.getByLabel("实验名称")).not.toHaveValue("对照一");
  expect(writes).toEqual(["data", "generate"]);
});

test("HDFS 读取失败时不显示空目录，上传失败保留文件供用户决定是否重试", async ({
  page,
}) => {
  const { writes } = await setup(page);
  let failRead = true;
  await page.route("**/work/data", (route) =>
    failRead || route.request().method() === "POST"
      ? route.fulfill({ status: 409, json: { code: "SOURCE_CHANGED" } })
      : route.fallback(),
  );
  await page.goto(origin + "#data");
  await expect(page.locator(".live-work [role=alert]")).toContainText(
    "SOURCE_CHANGED",
  );
  await expect(page.locator("main")).not.toContainText("尚无输入");
  failRead = false;
  await button(page, "重新读取输入").click();
  await expect(page.locator("main")).toContainText("尚无输入");
  await button(page, "作业中心").click();
  await button(page, "添加输入").click();
  await page.locator(".add-input input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await expect(page.locator(".add-input [role=alert]")).toContainText(
    "SOURCE_CHANGED",
  );
  await expect(button(page, "上传至 HDFS")).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(button(page, "核对作业")).toBeDisabled();
  expect(writes).toEqual(["data"]);
});
