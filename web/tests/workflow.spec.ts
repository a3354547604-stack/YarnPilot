import { chooseOption } from "./choose";
import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { reading, serveMonitor } from "./monitor-fixture";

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

test("读取失败和未配置分别引导，查看应用不会要求配置客户端", async ({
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
  await expect(page.locator(".work-client form")).toBeVisible();
  await expect(button(page, "检查并启用")).toBeVisible();
  await button(page, "作业中心").click();
  await expect(page).toHaveURL(origin + "#applications");
  await expect(page.locator(".job-access")).toHaveCount(0);
  await expect(button(page, "运行记录")).toBeVisible();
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
  await button(page, "编辑配置").click();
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
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "id0",
  );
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
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "id1",
  );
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
  await chooseOption(page.locator(".exp-limits .glass-select"), "2");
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
  await expect(page.locator(".exp-line .glass-select").first()).toHaveAttribute(
    "value",
    "id0",
  );
  await expect(page.locator(".exp-limits input").first()).toHaveValue("6");
  await expect(page.locator(".exp-budget")).toContainText("预算不足");
  await expect(save).toBeEnabled();
  await button(page, "运行记录").click();
  files[1] = { ...files[1], id: "replacement" };
  await button(page, "性能实验").click();
  await expect(page.locator(".exp-line .glass-select").first()).toHaveAttribute(
    "value",
    "",
  );
  await expect(save).toBeDisabled();
  await chooseOption(
    page.locator(".exp-line .glass-select").first(),
    "replacement",
  );
  await expect(save).toBeEnabled();
  for (const width of [360, 390, 768, 1024, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBe(width);
  }
  await button(page, "放弃草稿").click();
  await button(page, "继续编辑").click();
  await expect(page.getByLabel("实验名称")).toHaveValue("对照一");
  await button(page, "放弃草稿").click();
  await button(page, "确认放弃").click();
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

const binding = {
  checked: "2026-01-01T00:00:00Z",
  cluster: "12345678",
  actor: "worker",
  target: { mode: "local", root: "/work" },
};
const input = {
  id: "file",
  kind: "words",
  name: "counts.txt",
  version: 3,
  rows: 2,
  sha: "abc123",
};

test("按来源查找运行，批量作业只能跳回对应任务管理", async ({ page }) => {
  const { writes } = await setup(page);
  const experiment = "e".repeat(32),
    optimization = "f".repeat(32);
  const group = {
    kind: "EXPERIMENT",
    experiment,
    optimization: null,
    name: "数据对照",
    round: 4,
    limit: 2,
  };
  const history = [
    null,
    group,
    { ...group, kind: "OPTIMIZATION", optimization },
  ].map((parent, i) => ({
    origin: parent,
    plan: {
      id: String(i + 1).repeat(32),
      draft: { template: "wordcount", name: "自定义" + i, queue: "root.test" },
      data: input,
      binding,
      output: "/out",
      expected: { units: 3, invalid: 0, cents: 0, lines: [] },
    },
    submitted: "2026-01-01T00:00:00Z",
    ended: i === 1 ? "2026-01-01T00:00:15Z" : null,
    state: i === 1 ? "SUCCEEDED" : "RUNNING",
    apps: [],
    log: "",
    issue: "",
    output: [],
  }));
  await page.route("**/work/runs?includeOrigin=true", (route) =>
    route.fulfill({ json: history }),
  );
  await page.goto(origin + "#runs");
  const source = page.getByLabel("作业来源");
  await expect(page.locator(".source-note")).toHaveText("本机记录");
  await expect(button(page, "停止作业")).toBeVisible();
  await button(page, "停止作业").click();
  await chooseOption(source, "OPTIMIZATION");
  await expect(page.locator(".parent-run")).toContainText("第 4 轮 · 并发 2");
  await expect(page.locator(".parent-run a")).toHaveAttribute(
    "href",
    "?experiment=" +
      experiment +
      "&view=optimize&optimization=" +
      optimization +
      "#experiments",
  );
  await expect(button(page, "确认停止关联应用")).toHaveCount(0);
  await expect(button(page, "停止作业")).toHaveCount(0);
  await chooseOption(source, "EXPERIMENT");
  await expect(page.locator(".parent-run")).toContainText("第 2 组 · 并发 2");
  await expect(page.locator(".parent-run a")).toHaveAttribute(
    "href",
    "?experiment=" + experiment + "#experiments",
  );
  await expect(button(page, "沿用参数新建作业")).toHaveCount(0);
  await chooseOption(source, "");
  await page.getByLabel("搜索运行记录").fill("root.test");
  await page.getByRole("button", { name: /未结束/ }).click();
  await expect(page.locator(".studio-list button")).toHaveCount(2);
  await chooseOption(source, "MANUAL");
  await expect(page.locator(".studio-list button")).toHaveCount(1);
  await expect(button(page, "停止作业")).toBeVisible();
  await button(page, "清除筛选").click();
  await expect(page.locator(".studio-list button")).toHaveCount(3);
  expect(writes).toEqual([]);
});

test("缺少 Hive 时在选模板前说明，搜索输入不会保留已隐藏文件的删除确认", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  files.push({ ...input, kind: "orders", name: "sales.csv" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + "#data");
  await expect(page.locator(".run-with button")).toHaveCount(1);
  await expect(page.locator(".run-with")).toContainText("商品销售额统计");
  await expect(page.locator("#input-upload")).toBeHidden();
  await button(page, "添加输入文件").click();
  await expect(button(page, "上传至 HDFS")).toBeVisible();
  await button(page, "收起上传表单").click();
  await expect(page.locator("#input-upload")).toBeHidden();
  await button(page, "删除版本").click();
  await expect(page.locator(".notice")).toContainText("sales.csv · v3");
  const search = page.getByLabel("搜索输入版本");
  await search.fill("不存在");
  await expect(button(page, "确认删除")).toHaveCount(0);
  await expect(button(page, "删除版本")).toHaveCount(0);
  await search.fill("ABC123");
  await expect(button(page, "确认删除")).toHaveCount(0);
  await expect(button(page, "删除版本")).toBeVisible();
  await button(page, "作业中心").click();
  await page
    .locator(".studio-list button")
    .filter({ hasText: "每日订单汇总" })
    .click();
  await expect(page.locator(".live-work [role=alert]")).toContainText(
    "需要 Hive CLI",
  );
  await expect(button(page, "核对作业")).toBeDisabled();
  await button(page, "性能实验").click();
  await button(page, "新建实验").click();
  await expect(
    page.getByRole("checkbox", { name: /每日订单汇总/ }),
  ).toBeDisabled();
  await expect(
    page.getByRole("checkbox", { name: /每日订单汇总/ }),
  ).not.toBeChecked();
  expect(writes).toEqual([]);
});

test("提交核对过期后重新核对，只有再次明确确认才可提交", async ({ page }) => {
  const { files, writes } = await setup(page);
  files.push(input);
  let version = 0;
  await page.route("**/work/reviews", (route) =>
    route.fulfill({
      json: {
        id: "review" + ++version,
        draft: route.request().postDataJSON(),
        binding,
        data: input,
        output: "/out/" + version,
        expected: { units: 3, invalid: 0, cents: 0, lines: [] },
      },
    }),
  );
  await page.route("**/work/runs/review1", (route) =>
    route.fulfill({ status: 409, json: { code: "REVIEW_EXPIRED" } }),
  );
  await page.goto(origin + "#jobs");
  await button(page, "核对作业").click();
  await button(page, "确认提交到 YARN").click();
  await button(page, "重新核对作业").click();
  await expect(page.locator(".review")).toContainText("/out/2");
  await expect(button(page, "确认提交到 YARN")).toBeEnabled();
  expect(writes).toEqual(["reviews", "review1", "reviews"]);
});

test("当前集群 ID 变化后保留快照和应用编号，不引导访问另一集群的同名应用", async ({
  page,
}) => {
  const { writes } = await setup(page);
  await page.route("**/clusters/test/overview**", (route) =>
    route.fulfill({ json: { ...reading(), clusterId: "87654321" } }),
  );
  await page.route("**/work/runs?includeOrigin=true", (route) =>
    route.fulfill({
      json: [
        {
          origin: null,
          plan: {
            id: "a".repeat(32),
            draft: {
              template: "wordcount",
              name: "历史词频",
              queue: "default",
            },
            data: input,
            binding,
            output: "/out",
          },
          submitted: "2026-01-01T00:00:00Z",
          ended: "2026-01-01T00:00:12Z",
          state: "SUCCEEDED",
          apps: [
            {
              id: "application_12345678_0123",
              started: 1,
              finished: 1001,
              result: "SUCCEEDED",
            },
          ],
          issue: "",
          log: "",
          output: [],
        },
      ],
    }),
  );
  await page.goto(origin + "#runs");
  await expect(page.locator(".warning")).toContainText("集群 ID 已变化");
  await expect(page.locator(".run-source code")).toHaveText(
    "application_12345678_0123",
  );
  await expect(page.locator(".run-source a")).toHaveCount(0);
  await expect(button(page, "沿用参数新建作业")).toHaveCount(0);
  await page.route("**/work/client/check", (r) =>
    r.fulfill({
      json: {
        ...binding,
        profile: "test",
        checked: new Date().toISOString(),
        ready: true,
        info: {},
        cluster: "87654321",
      },
    }),
  );
  await button(page, "重新检查客户端").click();
  await expect(button(page, "确认启用")).toBeVisible();
  await expect(page.locator(".client-change code")).toHaveText(
    "12345678 → 87654321",
  );
  expect(writes).toEqual(["check"]);
});

test("从历史作业复用参数前确认覆盖，取消保留原草稿，替换也不提交", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  files.push(input);
  await page.route("**/work/runs?includeOrigin=true", (route) =>
    route.fulfill({
      json: [
        {
          origin: null,
          plan: {
            id: "b".repeat(32),
            draft: {
              template: "wordcount",
              name: "旧参数",
              queue: "root.old",
              input: input.id,
            },
            data: input,
            binding,
            output: "/out",
          },
          submitted: "2026-01-01T00:00:00Z",
          ended: "2026-01-01T00:00:20Z",
          state: "SUCCEEDED",
          apps: [],
          issue: "",
          log: "",
          output: [],
        },
      ],
    }),
  );
  await page.goto(origin + "#jobs");
  const field = page.getByLabel("作业名称");
  await field.fill("未保存");
  await expect(field).toHaveValue("未保存");
  await button(page, "运行记录").click();
  await button(page, "沿用参数新建作业").click();
  await button(page, "保留原草稿").click();
  await button(page, "作业模板").click();
  await expect(field).toHaveValue("未保存");
  await button(page, "运行记录").click();
  await button(page, "沿用参数新建作业").click();
  await button(page, "替换草稿").click();
  await expect(field).toHaveValue("旧参数");
  await expect(page.getByLabel("队列", { exact: true })).toHaveValue(
    "root.old",
  );
  await expect(button(page, "核对作业")).toBeEnabled();
  expect(writes).toEqual([]);
});
