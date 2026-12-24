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
async function setup(page: Page, reportQueues = true) {
  await serveMonitor(page, resolve("dist/index.html"), origin);
  if (!reportQueues) await page.route("**/clusters/test/overview", route => {
    const sample = reading();
    sample.summary.queues = [];
    return route.fulfill({ json: sample });
  });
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
  const mapped = (d: (typeof files)[number]) => ({
    ...d,
    version: 0,
    size: 16,
    meta: {
      source: "upload",
      fileId: d.id,
      path: "inputs/" + d.name,
      modified: 1700000000000,
    },
  });
  await page.route(/\/api\/v1\/work\/(data|files)/, (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "GET") {
      return route.fulfill({
        json: /\/(data|files)$/.test(url.pathname)
          ? files.map(mapped)
          : {
              text: "blue blue",
              path: "/input",
              sha: "abc",
              permission: "rw-",
            },
      });
    }
    expect(req.headers()["x-yarnpilot-client"]).toBe("2026-01-01T00:00:00Z");
    const kind = url.searchParams.get("kind") ?? req.postDataJSON().kind;
    const name = url.searchParams.get("name");
    const saved = {
      id: "id" + files.length,
      name: name ?? kind,
      kind,
      version: files.length + 1,
      rows: 2,
      sha: "abc",
    };
    files.unshift(saved);
    return route.fulfill({ json: mapped(saved) });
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

test("拖入、换名和取消只作用于本地，非法文本不发送，确认上传才写入原名文件", async ({
  page,
}) => {
  const { writes, files } = await setup(page);
  await page.goto(origin + "#data");
  await button(page, "上传文件").click();
  const upload = button(page, "上传至 HDFS");
  const input = page.locator("input[type=file]");
  await expect(input).toBeEnabled();
  await input.setInputFiles({
    ...file,
    buffer: Buffer.from([0xff, 0x1, 0x32]),
  });
  await upload.click();
  await expect(page.getByRole("alert")).toContainText("UTF-8");
  await button(page, "取消选择文件").click();
  await expect(input).toBeFocused();
  await expect(upload).toBeDisabled();
  await expect(page.getByRole("alert")).toHaveCount(0);
  const zone = page.locator(".file-drop");
  const drag = async (names: string[]) => {
    const transfer = await page.evaluateHandle((names) => {
      const transfer = new DataTransfer();
      for (const name of names)
        transfer.items.add(
          new File(["blue green"], name, { type: "text/plain" }),
        );
      return transfer;
    }, names);
    await zone.dispatchEvent("dragover", { dataTransfer: transfer });
    await expect(zone).toHaveAttribute("data-dragging", "true");
    await zone.dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose();
    await expect(zone).toHaveAttribute("data-dragging", "false");
  };
  await drag(["one.txt", "two.txt"]);
  await expect(page.getByRole("alert")).toContainText("一次只能上传一个文件");
  await expect(upload).toBeDisabled();
  await drag(["明细 (2).txt"]);
  const name = page.getByLabel("HDFS 文件名");
  await expect(name).toHaveValue("明细 (2).txt");
  await expect(upload).toBeDisabled();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("明细-2.txt");
  await expect(upload).toBeEnabled();
  await expect(zone).toContainText("明细 (2).txt");
  expect(writes).toEqual([]);
  await upload.click();
  await expect(page.locator(".input-list button")).toContainText("明细-2.txt");
  await expect(upload).toBeHidden();
  await expect(name).toHaveCount(0);
  expect(writes).toEqual(["upload"]);
  expect(files[0].name).toEqual("明细-2.txt");
});

test("上传只写一次，保留各模板的作业名称、队列和指定版本", async ({ page }) => {
  const { files, writes } = await setup(page, false);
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
  await button(page, "上传文件").click();
  await page.locator("input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await expect(
    page.getByRole("status").filter({ hasText: "已保存" }),
  ).toContainText("input.txt 已保存");
  await expect(button(page, "上传至 HDFS")).toBeHidden();
  await expect(button(page, "上传文件")).toBeFocused();
  await button(page, "用于作业").click();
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
  expect(writes).toEqual(["upload", "upload"]);
});

test("实验在原位补输入，切页后恢复顺序、预算与绑定版本，失效版本不自动替换", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  await page.goto(origin + "#experiments");
  await button(page, "新建实验").click();
  const save = button(page, "保存并核对");
  await expect(save).toBeDisabled();
  await expect(page.getByLabel("实验名称")).toHaveValue("");
  await expect(page.locator(".plan-advanced input").first()).not.toBeVisible();
  await chooseOption(page.getByRole("combobox", { name: "YARN 队列" }), "analytics");
  await page.getByLabel("实验名称").fill("对照一");
  await page.getByRole("checkbox", { name: "访问日志分析" }).uncheck();
  await expect(page.locator(".exp-line")).toHaveCount(1);
  await expect(save).toBeDisabled();
  await page.getByRole("checkbox", { name: "通用词频统计" }).check();
  await button(page, "上移 通用词频统计").click();
  await chooseOption(page.locator(".exp-limits .glass-select"), "2");
  await page.locator(".plan-advanced summary").click();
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
  await expect(page.getByRole("combobox", { name: "YARN 队列" })).toHaveText("analytics");
  await expect(page.locator(".exp-limits input").first()).toHaveValue("6");
  await expect(page.locator(".exp-budget")).toContainText("上限低于计划次数");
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
  await expect(page.getByRole("dialog", {name:"放弃这份实验草稿？"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button(page, "放弃草稿").click();
  await button(page, "继续编辑").click();
  await expect(page.getByLabel("实验名称")).toHaveValue("对照一");
  await button(page, "放弃草稿").click();
  await button(page, "确认放弃").click();
  await button(page, "新建实验").click();
  await expect(page.getByLabel("实验名称")).toHaveValue("");
  expect(writes).toEqual(["upload", "generate-as"]);
});

test("HDFS 读取失败时不显示空目录，上传失败保留文件供用户决定是否重试", async ({
  page,
}) => {
  const { writes } = await setup(page);
  let failRead = true;
  await page.route("**/work/files**", (route) =>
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
  await button(page, "重试").click();
  await expect(page.locator("main")).toContainText("目录为空");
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
  expect(writes).toEqual(["upload"]);
});

test("直接浏览工作区子目录，读取失败显示重试，空目录可以上行", async ({
  page,
}) => {
  await setup(page);
  let tries = 0;
  await page.route("**/work/files?*", (route) => {
    const path = new URL(route.request().url()).searchParams.get("path");
    if (path === "outputs")
      return route.fulfill({
        json: [
          {
            id: "folder",
            name: "my-output",
            kind: "",
            size: 0,
            meta: { source: "folder", path: "outputs/my-output" },
          },
        ],
      });
    if (path === "outputs/my-output" && !tries++)
      return route.fulfill({ status: 409, json: { code: "SOURCE_CHANGED" } });
    return route.fulfill({ json: [] });
  });
  await page.goto(origin + "#data");
  await button(page, "打开目录 outputs").click();
  await page.locator(".input-list button").click();
  await expect(page.getByRole("alert")).toContainText("SOURCE_CHANGED");
  await expect(page.getByText("目录为空")).not.toBeVisible();
  await button(page, "重试").click();
  await expect(page.getByText("目录为空")).toBeVisible();
  await button(page, "上级").click();
  await expect(page.locator(".input-list")).toContainText("my-output");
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

test("上传窗口不撑高文件列表，关闭保留焦点和上传草稿", async ({ page }) => {
  const { files } = await setup(page);
  files.push(input);
  await page.goto(origin + "#data");
  const list = page.locator(".input-list");
  await list.locator("button").first().click();
  await expect(page.locator(".file-preview pre")).toBeVisible();
  await page.getByLabel("搜索文件").fill("counts");
  const before = await list.boundingBox();
  const add = button(page, "上传文件");
  await add.click();
  await page.locator("input[type=file]").setInputFiles(file);
  await page.getByLabel("HDFS 文件名").fill("新 文件.txt");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(page.getByLabel("搜索文件")).toHaveValue("counts");
  expect(await list.boundingBox()).toEqual(before);
  await add.click();
  await expect(page.getByLabel("HDFS 文件名")).toHaveValue("新 文件.txt");
});
test("工作目录树沿当前分支展开，折叠不重读目录", async ({ page }) => {
  await setup(page);
  const paths: string[] = [];
  await page.route("**/work/files?*", route => {
    const path = new URL(route.request().url()).searchParams.get("path")!;
    paths.push(path);
    const name = path === "outputs" ? "experiments" : path === "outputs/experiments" ? "2026-01-01" : "";
    return route.fulfill({json:{next:null,items:name ? [{
      id:name, name, size:0, meta:{source:"folder",path:path+"/"+name},
    }] : []}});
  });
  await page.goto(origin+"#data");
  await button(page,"打开目录 outputs").click();
  await button(page,"打开目录 experiments").click();
  await expect(button(page,"打开目录 2026-01-01")).toBeVisible();
  await button(page,"收起 outputs").click();
  await expect(button(page,"打开目录 2026-01-01")).toHaveCount(0);
  await button(page,"展开 outputs").click();
  await expect(button(page,"打开目录 2026-01-01")).toBeVisible();
  await button(page,"目录树").click();
  await expect(page.locator(".fh-tree")).toHaveCount(0);
  await expect(page.locator(".fh-crumb")).toContainText("outputs/experiments");
  expect(paths).toEqual(["inputs","outputs","outputs/experiments"]);
});

test("存储用量隐藏完整地址，空间与数量配额各自按需展示", async ({ page }) => {
  await setup(page);
  const root = {space:1024, logical:512, files:4, directories:2, namesQuota:-1, spaceQuota:-1};
  await page.route("**/work/storage", r=>r.fulfill({json:{
    sizes:{".":root}, issues:{}, availability:{}, outputs:[], temporary:[], at:new Date().toISOString(),
  }}));
  await page.goto(origin+"#data");
  await button(page,"存储用量").click();
  await expect(page.locator(".si-main")).toBeVisible();
  await expect(page.locator(".si-where code")).toBeHidden();
  await expect(page.locator(".si-quota")).toHaveCount(0);
  await page.locator(".si-where summary").click();
  await expect(page.locator(".si-where code")).toBeVisible();
  await expect(page.locator(".si-where")).toContainText("未设置");
  root.namesQuota = 10;
  await button(page,"刷新存储用量").click();
  await expect(page.locator(".si-quota strong")).toHaveText("4");
  root.spaceQuota = 1024;
  await button(page,"刷新存储用量").click();
  await expect(page.locator(".si-quota")).toHaveCount(2);
  await expect(page.locator(".si-quota strong").first()).toHaveText("0 B");
});

test("文件页只显示两类文件，早期结果从作业输出进入", async ({ page }) => {
  await setup(page);
  await page.route("**/work/data/browse", r=>r.fulfill({json:[{name:"runs",folder:true}]}));
  await page.route("**/work/files?*",r=>r.fulfill({json:[]}));
  await page.goto(origin+"#data");
  await expect(page.locator(".fh-switch button")).toHaveCount(0);
  await expect(page.locator(".fh-tree")).toContainText("输入文件");
  await expect(page.locator(".fh-tree")).toContainText("作业输出");
  await expect(page.locator(".earlier-files")).toHaveCount(0);
  await button(page,"打开目录 outputs").click();
  await button(page,"查看早期作业的输出").click();
  await expect(page.locator(".fh-crumb")).toContainText("runs");
  await button(page,"返回当前目录").click();
  await expect(page.locator(".fh-crumb")).toContainText("outputs");
});

test("旧版只读，冲突预览不写入，不混入当前输入", async ({ page }) => {
  const { writes } = await setup(page);
  await page.route("**/work/files?*", (r) => r.fulfill({ json: [input] }));
  await page.route("**/work/files/migration-preview", (r) =>
    r.fulfill({
      json: [
        {
          name: input.name,
          status: "CONFLICT",
          from: "inputs/file/data",
          to: "inputs/counts.txt",
        },
      ],
    }),
  );
  await page.goto(origin + "#data");
  await expect(page.getByText("目录为空")).toBeVisible();
  await button(page, "查看早期保存的输入文件 (1)").click();
  await page.locator(".input-list button").click();
  await expect(page.locator(".file-preview pre")).toBeVisible();
  await expect(button(page, "文件操作")).toHaveCount(0);
  await button(page, "迁移预览").click();
  await expect(page.locator(".fh-confirm")).toContainText("同名冲突");
  expect(writes).toEqual([]);
});
test("重名冲突可以取消、另存或携带原选择标记覆盖", async ({ page }) => {
  const { files } = await setup(page);
  files.push(input);
  await page.route("**/work/files/conflict?*", (r) =>
    r.fulfill({ json: { file: input, managed: true, busy: false } }),
  );
  let overwritten = false;
  await page.route("**/work/files/upload?*", (r) => {
    const params = new URL(r.request().url()).searchParams;
    if (params.get("replace") === input.id) {
      overwritten = true;
      return r.fallback();
    }
    return r.fulfill({ status: 409, json: { code: "FILE_EXISTS" } });
  });
  await page.goto(origin + "#data");
  await button(page, "上传文件").click();
  await page
    .locator("input[type=file]")
    .setInputFiles({ ...file, name: input.name });
  await button(page, "上传至 HDFS").click();
  await expect(page.getByLabel("另存为")).toHaveValue("counts-2.txt");
  await button(page, "取消").click();
  expect(overwritten).toBe(false);
  await button(page, "上传至 HDFS").click();
  await button(page, "覆盖文件").click();
  await expect(page.locator(".fh-feedback")).toContainText("已保存");
  expect(overwritten).toBe(true);
});
test("只读文件选择模板后自动关联，不开放删除", async ({ page }) => {
  const { writes, files } = await setup(page);
  files.push({ ...input, id: "registered" });
  const data = {
    ...input,
    size: 14,
    kind: "",
    meta: { source: "external", path: "inputs/counts.txt" },
  };
  await page.route("**/work/files?*", (r) => r.fulfill({ json: [data] }));
  await page.route("**/work/files/file/register", (r) =>
    r.fulfill({
      json: {
        ...data,
        id: "registered",
        kind: "words",
        meta: { ...data.meta, source: "registered" },
      },
    }),
  );
  await page.goto(origin + "#data");
  await page.locator(".input-list button").click();
  await expect(button(page, "文件操作")).toHaveCount(0);
  await button(page, "用于作业").click();
  await page.locator(".fh-menu button").first().click();
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "registered",
  );
  expect(writes).toEqual(["register"]);
});

test("双模板从文件选择配置入口，窄屏不溢出且不直接提交", async ({ page }) => {
  const { files, writes } = await setup(page);
  const order = {
    ...input,
    kind: "orders",
    name: "orders.csv",
    expected: {
      sales: { units: 10, invalid: 0, cents: 1234 },
      daily: { units: 9, invalid: 1, cents: 1200 },
    },
  };
  files.push(order);
  await page.route("**/work/client", (r) =>
    r.fulfill({
      json: {
        ...binding,
        profile: "test",
        ready: true,
        fs: "hdfs://test",
        info: { hive: "yes" },
      },
    }),
  );
  await page.goto(origin + "#data");
  await page.locator(".input-list button").click();
  await expect(button(page, "用于作业")).toBeVisible();
  for (const width of [1158, 820, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  await button(page, "用于作业").click();
  await page
    .locator(".fh-menu button")
    .filter({ hasText: "每日订单汇总" })
    .click();
  await expect(page.locator(".studio-list [aria-pressed=true]")).toContainText(
    "Hive SQL",
  );
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "file",
  );
  expect(writes).toEqual([]);
});

test("HDFS 加载慢或失败仍能填参数，重试不改用户选择，核对与提交分别防重", async ({
  page,
}) => {
  const { writes, files } = await setup(page, false);
  const logs = { ...input, kind: "logs", id: "logs", name: "requests.txt" };
  files.push(input, logs);
  let failFirst = true;
  let release!: () => void;
  const hold = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  await page.route("**/work/data", async (route) => {
    if (!failFirst) return route.fallback();
    await hold();
    failFirst = false;
    await route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
  });
  await page.goto(origin + "#jobs");
  await expect(page.getByText("正在读取 HDFS 输入文件…")).toBeVisible();
  await expect(page.locator(".studio-list button:disabled")).toHaveCount(0);
  await page.locator(".studio-list button").nth(2).click();
  const name = page.getByLabel("作业名称");
  const queue = page.getByLabel("队列", { exact: true });
  await name.fill("夜间日志");
  await queue.fill("root.night");
  await expect(button(page, "添加输入")).toBeDisabled();
  await expect(button(page, "核对作业")).toBeDisabled();
  release();
  await expect(button(page, "重新读取输入")).toBeEnabled();
  await page.locator(".studio-list button").first().click();
  await page.locator(".studio-list button").nth(2).click();
  await button(page, "重新读取输入").click();
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "logs",
  );
  await expect(name).toHaveValue("夜间日志");
  await expect(queue).toHaveValue("root.night");
  await expect(page.locator(".job-editor [role=alert]")).toHaveCount(0);
  let draft: Record<string, string> | undefined;
  await page.route("**/work/reviews", async (route) => {
    draft = route.request().postDataJSON();
    await hold();
    await route.fulfill({
      json: {
        id: "review",
        draft,
        binding,
        data: logs,
        output: "/out",
        expected: { units: 2, invalid: 0, cents: 0, lines: [] },
      },
    });
  });
  await page.route("**/work/runs/review", async (route) => {
    await hold();
    await route.fulfill({ status: 409, json: { code: "REVIEW_EXPIRED" } });
  });
  await button(page, "核对作业").click();
  await expect(button(page, "正在核对…")).toBeDisabled();
  await expect
    .poll(() => draft)
    .toMatchObject({
      name: "夜间日志",
      queue: "root.night",
      input: "logs",
      template: "access",
    });
  await expect(page.locator(".studio-list button:disabled")).toHaveCount(5);
  release();
  const reviewDetails = page.locator(".review details");
  await expect(reviewDetails.locator("summary")).toBeVisible();
  expect(await page.locator(".review").innerText()).not.toContain("SHA-256");
  await reviewDetails.locator("summary").click();
  expect(await reviewDetails.innerText()).toContain("SHA-256");
  await button(page, "确认提交到 YARN").click();
  await expect(button(page, "正在提交…")).toBeDisabled();
  await expect.poll(() => writes).toEqual(["reviews", "review"]);
  release();
  await expect(button(page, "重新核对作业")).toBeEnabled();
  expect(writes).toEqual(["reviews", "review"]);
});

test("切换文件时迟到的预览不能覆盖当前版本，预览失败只重试本文件，切页保留选择", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  files.push(
    input,
    { ...input, id: "other", version: 4, name: "other.txt" },
    { ...input, id: "third", version: 5, name: "third.txt" },
  );
  let finishFirst!: () => void;
  let reads = 0,
    attempts = 0;
  await page.route("**/work/files?*", (r) => {
    reads++;
    return r.fallback();
  });
  await page.route("**/work/files/file/preview?*", async (r) => {
    await new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    await r.fulfill({
      json: { text: "first-only", path: "/file", sha: "abc123" },
    });
  });
  await page.route("**/work/files/other/preview?*", (r) =>
    r.fulfill({ json: { text: "second-only", path: "/other", sha: "abc123" } }),
  );
  await page.route("**/work/files/third/preview?*", (r) =>
    ++attempts === 1
      ? r.fulfill({ status: 503, json: { code: "UNREACHABLE" } })
      : r.fulfill({
          json: { text: "third-only", path: "/third", sha: "abc123" },
        }),
  );
  await page.goto(origin + "#data");
  await page.locator(".input-list button").first().click();
  await expect.poll(() => typeof finishFirst).toBe("function");
  const items = page.locator(".input-list button");
  await items.nth(1).click();
  const preview = page.locator(".file-preview pre");
  await expect(preview).toHaveText("second-only");
  const late = page.waitForResponse("**/work/files/file/preview?*");
  finishFirst();
  await late;
  await expect(page.getByRole("link", { name: "下载" })).toHaveAttribute(
    "href",
    /\/other\/download\?dir=inputs$/,
  );
  await expect(preview).toHaveText("second-only");
  await items.nth(2).click();
  await expect(button(page, "重新加载预览")).toBeVisible();
  await expect(button(page, "文件操作")).toHaveCount(0);
  await expect(button(page, "用于作业")).toHaveCount(0);
  await button(page, "重新加载预览").click();
  await expect(preview).toHaveText("third-only");
  expect(reads).toBe(1);
  const search = page.getByLabel("搜索文件");
  await search.fill("third");
  await button(page, "用于作业").click();
  await expect(page.locator("#job-input-version")).toHaveAttribute(
    "value",
    "third",
  );
  await button(page, "数据管理").click();
  await expect(search).toHaveValue("third");
  await expect(preview).toHaveText("third-only");
  await expect(items).toHaveCount(1);
  expect(writes).toEqual([]);
});

test("输入列表异步恢复后，窄屏和宽屏都能直接看到之前选择的长文件名", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  const longName = "交易明细".repeat(18) + ".txt";
  for (let i = 0; i < 14; i++) {
    files.push({
      ...input,
      id: "picked" + i,
      name: i === 13 ? longName : "counts-" + i + ".txt",
    });
  }
  await page.goto(origin + "#data");
  const list = page.locator(".input-list");
  const picked = list.getByRole("button", { name: new RegExp(longName) });
  await picked.click();
  for (const width of [375, 1366]) {
    await button(page, "作业中心").click();
    await expect(list).toHaveCount(0);
    await page.setViewportSize({ width, height: 862 });
    await button(page, "数据管理").click();
    if (width >= 850) await picked.click();
    await expect(picked).toHaveAttribute("aria-pressed", "true");
    if (width < 850) {
      await picked.click();
      await expect(page.locator(".file-preview pre")).toBeVisible();
      await button(page, "文件列表").click();
    } else await expect(page.locator(".file-preview pre")).toBeVisible();
    await expect
      .poll(() =>
        picked.evaluate((el) => {
          const rect = el.getBoundingClientRect(),
            parent = el.parentElement!.getBoundingClientRect();
          return (
            rect.left >= parent.left - 1 &&
            rect.right <= parent.right + 1 &&
            rect.top >= parent.top - 1 &&
            rect.bottom <= parent.bottom + 1
          );
        }),
      )
      .toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
  }
  expect(writes).toEqual([]);
});

test("运行中删除被拦截，切换文件撤销确认", async ({ page }) => {
  const { files } = await setup(page);
  files.push(input, { ...input, name: "free.txt", id: "free" });
  let deletes = 0;
  await page.route("**/work/files/file?confirm=file", (r) => {
    expect(r.request().method()).toBe("DELETE");
    deletes++;
    return r.fulfill({ status: 409, json: { code: "FILE_IN_USE" } });
  });
  await page.goto(origin + "#data");
  await page.locator(".input-list button").first().click();
  await button(page, "文件操作").click();
  await button(page, "删除文件").click();
  await button(page, "确认删除").click();
  await expect(page.getByRole("alert")).toContainText("使用中");
  await page.locator(".input-list button").last().click();
  await expect(button(page, "确认删除")).toHaveCount(0);
  await expect(button(page, "文件操作")).toBeVisible();
  expect(deletes).toBe(1);
});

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
  await button(page, "作业模板").click();
  await button(page, "运行记录").click();
  await expect(page.getByLabel("搜索运行记录")).toHaveValue("root.test");
  await expect(source).toHaveAttribute("value", "MANUAL");
  await expect(page.locator(".run-list button")).toHaveCount(1);
  await expect(page.locator(".run-list")).toContainText("counts.txt");
  await expect(page.locator(".run-list")).not.toContainText("11111111");
  await page.getByLabel("搜索运行记录").fill("11111111");
  await expect(page.locator(".run-list")).toContainText("11111111");
  await expect(page.locator(".studio-count")).toHaveText("1 / 3");
  await page.addScriptTag({
    content:
      'Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async value=>{document.body.dataset.lastCopy=value}}})',
  });
  await page.getByText("运行快照", { exact: true }).click();
  const copy = button(page, "复制运行 ID");
  await copy.click();
  await expect(copy).toContainText("已复制");
  await expect(page.locator("body")).toHaveAttribute(
    "data-last-copy",
    "1".repeat(32),
  );
  await page.addScriptTag({
    content: 'Object.defineProperty(navigator,"clipboard",{value:undefined})',
  });
  await copy.click();
  await expect(copy).toContainText("请手动复制");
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
  await page.locator(".input-list button").click();
  await expect(button(page, "用于作业")).toBeVisible();
  await button(page, "文件操作").click();
  await button(page, "删除文件").click();
  await expect(page.locator(".fh-confirm")).toContainText("sales.csv");
  await page.keyboard.press("Escape");
  await expect(button(page, "确认删除")).toHaveCount(0);
  await button(page, "文件列表").click();
  await page.getByLabel("搜索文件").fill("不存在");
  await expect(button(page, "确认删除")).toHaveCount(0);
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

test("键盘移动焦点不会误选模板，核对返回后仍定位到编辑区且不提交", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  files.push(input);
  await page.route("**/work/reviews", (r) =>
    r.fulfill({
      json: {
        id: "key-review",
        draft: r.request().postDataJSON(),
        binding,
        data: input,
        output: "/out",
        expected: { units: 2, invalid: 0, cents: 0, lines: [] },
      },
    }),
  );
  await page.goto(origin + "#jobs");
  const templates = page.locator(".studio-list button");
  await templates.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(templates.nth(1)).toBeFocused();
  await expect(templates.first()).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("End");
  await expect(templates.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(templates.first()).toBeFocused();
  const name = page.getByLabel("作业名称");
  await name.fill("按键操作");
  const review = button(page, "核对作业");
  await expect(review).toBeEnabled();
  await review.press("Enter");
  await expect(page.locator(".job-editor h2")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("按键操作");
  await review.click();
  await button(page, "返回编辑").click();
  await expect(name).toBeFocused();
  expect(writes).toEqual(["reviews", "reviews"]);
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
  await expect(page.getByLabel("队列", { exact: true })).toHaveAttribute(
    "value", "root.old",
  );
  await expect(button(page, "核对作业")).toBeEnabled();
  expect(writes).toEqual([]);
});

test("文件页初始不读取预览，关闭详情保留滚动位置，排序不写入", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  files.push(
    ...Array.from({ length: 32 }, (_, i) => ({
      ...input,
      id: "f" + i,
      name: "file-" + (31 - i) + ".txt",
    })),
  );
  let reads = 0;
  await page.route("**/work/files/*/preview?*", (r) => {
    reads++;
    return r.fulfill({
      json: { text: "blue", path: "/work/inputs/file", busy: true },
    });
  });
  await page.goto(origin + "#data");
  const list = page.locator(".input-list"),
    rows = list.locator("button");
  await expect(rows).toHaveCount(32);
  await expect(page.locator(".fh-detail")).toHaveCount(0);
  expect(reads).toBe(0);
  await button(page, "按名称排序").click();
  await expect(rows.first()).toContainText("file-0.txt");
  await rows.nth(20).scrollIntoViewIfNeeded();
  const scroll = await list.evaluate((n) => n.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await rows.nth(20).click();
  await expect(page.locator(".fh-meta")).toContainText("使用中");
  await button(page, "文件操作").click();
  await expect(button(page, "删除文件")).toBeDisabled();
  await page.keyboard.press("Escape");
  await button(page, "关闭详情").click();
  await expect(page.locator(".fh-detail")).toHaveCount(0);
  expect(await list.evaluate((n) => n.scrollTop)).toBe(scroll);
  await button(page, "按名称排序").click();
  await expect(rows.first()).toContainText("file-31.txt");
  expect(writes).toEqual([]);
});

test("目录只取本页，筛选无结果时仍可翻页，游标失效从头重读", async ({ page }) => {
  await setup(page);
  let requests = 0;
  await page.route("**/work/files?*", (route) => {
    requests++;
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    if (cursor && requests > 2)
      return route.fulfill({ status: 409, json: { code: "DIRECTORY_CHANGED" } });
    const name = cursor ? "second.txt" : "first.txt";
    return route.fulfill({ json: {
      items: [{ ...input, id: name, name, meta: { source: "upload", path: "inputs/" + name } }],
      next: cursor ? null : "abc+/=",
    }});
  });
  await page.goto(origin + "#data");
  await expect(page.locator(".input-list")).toContainText("first.txt");
  expect(requests).toBe(1);
  await page.getByLabel("搜索文件").fill("second");
  await expect(page.getByText("本页无匹配文件")).toBeVisible();
  await button(page, "下一页").click();
  await expect(page.locator(".input-list")).toContainText("second.txt");
  await button(page, "上一页").click();
  await button(page, "下一页").click();
  await expect(page.getByRole("alert")).toContainText("目录已变化");
  await button(page, "重试").click();
  await expect(button(page, "上一页")).toBeDisabled();
});

test("队列从调度器读取，不把应用的历史队列或不存在的 default 当作可选队列", async ({ page }) => {
  await setup(page);
  await page.route("**/clusters/test/overview", route => {
    const sample = reading();
    sample.summary.queues = sample.summary.queues.filter(q => q.name !== "default");
    return route.fulfill({json: sample});
  });
  await page.goto(origin + "#jobs");
  const queue = page.getByRole("combobox", {name: "队列", exact: true});
  await expect(queue).toHaveText("请选择队列");
  await queue.click();
  await expect(page.getByRole("option")).toHaveText(["production", "analytics"]);
  await page.getByRole("option", {name: "production"}).click();
  await expect(queue).toHaveText("production");
});

test("窄屏从目录按钮切换工作目录，输入列表直接显示行数", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const {files} = await setup(page);
  files.push({...input, rows:40000});
  await page.goto(origin + "#data");
  await expect(page.locator(".input-list")).toContainText(/40,?000 行/);
  await expect(page.locator(".fh-tree")).toHaveCount(0);
  await button(page, "目录树").click();
  await button(page, "打开目录 outputs").click();
  await expect(page.locator(".fh-crumb")).toContainText("outputs");
  await expect(page.locator(".fh-tree")).toHaveCount(0);
  await expect(page.locator(".fh-switch")).toHaveCount(0);
});

test("切换目录等待响应时不沿用上一目录的文件数和占用", async ({page}) => {
  const {files} = await setup(page);
  files.push(input);
  let finish!: () => void;
  const pending = new Promise<void>(resolve => {finish = resolve;});
  await page.route("**/work/files?path=outputs&*", async route => {
    await pending;
    await route.fulfill({json: []});
  });
  await page.goto(origin + "#data");
  const count = page.locator(".fh-crumb small");
  await expect(count).toContainText("1 项");
  await button(page,"打开目录 outputs").click();
  try {
    await expect(page.locator(".fh-wait")).toBeVisible();
    await expect(count).toHaveCount(0);
  } finally {
    finish();
  }
  await expect(count).toHaveText("0 项");
});

test("耗时明细只拆分可核对的总时长，阶段和批次成本按需展开", async ({page}) => {
  await setup(page);
  const id = "b".repeat(32);
  const plan = {
    id, draft: {template:"wordcount", name:"测试用时", queue:"default"},
    data:input, binding, output:"/out",
    expected:{units:3,invalid:0,cents:0,lines:[]},
  };
  await page.route("**/work/runs?includeOrigin=true", route => route.fulfill({json:[{
    plan, submitted:"2026-01-01T00:00:00Z", ended:"2026-01-01T00:00:30Z",
    state:"SUCCEEDED", apps:[], log:"", issue:"", output:[],
  }]}));
  let reads = 0;
  await page.route("**/work/runs/*/timing", route => route.fulfill({json:{
    scope:"experiment", cleanupState:"CHECK",
    run: ++reads === 1 ? {
      elapsedMs:30000, yarnMs:20000, outsideMs:10000, launchWaitMs:8000,
      trace:{stages:{Map:40,verify:0},events:[]},
    } : {elapsedMs:30000,yarnMs:null,outsideMs:null,launchWaitMs:null},
    input:{preparationMs:2300,copyMs:1800,cleanupMs:null},
  }}));
  await page.goto(origin + "#runs");
  const panel = page.locator(".run-timing");
  await panel.locator(":scope > summary").click();
  await expect(panel.locator(".timing-share")).toBeVisible();
  await expect(panel.locator(".timing-parts dd")).toHaveText(["20.00 s","10.00 s"]);
  await expect(panel.locator(".timing-note")).toContainText("8.00 s");
  await expect(panel.getByText("临时文件需复核")).toBeVisible();
  await expect(panel.getByText("Map 任务累计")).not.toBeVisible();
  await panel.getByText("执行步骤").click();
  await expect(panel.getByText("Map 任务累计")).toBeVisible();
  await expect(panel.getByText("0 ms",{exact:true})).toBeVisible();
  await panel.getByText("整批作业共享的输入副本").click();
  await expect(panel.getByText("2.30 s")).toBeVisible();
  await button(page,"刷新耗时").click();
  await expect(panel.locator(".timing-share")).toHaveCount(0);
  await expect(panel.locator(".timing-parts dd")).toHaveText(["—","—"]);
  expect(reads).toBe(2);
});

test("两页同时查看用量时只重试繁忙的只读请求，离开后取消", async ({page}) => {
  const {writes} = await setup(page);
  let calls = 0;
  await page.route("**/work/storage", route => {
    expect(route.request().method()).toBe("GET");
    calls++;
    if (calls !== 2) return route.fulfill({status:409, json:{code:"CLIENT_BUSY"}});
    return route.fulfill({json:{
      sizes:{".":{space:4,logical:2,files:1,directories:0,namesQuota:-1,spaceQuota:-1}},
      issues:{},availability:{},outputs:[],temporary:[],at:new Date().toISOString(),
    }});
  });
  await page.goto(origin+"#data");
  await button(page,"存储用量").click();
  await expect(page.locator(".si-main")).toBeVisible();
  expect(calls).toBe(2);
  await button(page,"刷新存储用量").click();
  await expect.poll(() => calls).toBe(3);
  await button(page,"返回文件").click();
  await page.waitForTimeout(700);
  expect(calls).toBe(3);
  expect(writes).toEqual([]);
});

test("窄屏可逐项切换模板，只读文件跨格式需明确选择，实验优先匹配格式", async ({page}) => {
  const {writes} = await setup(page);
  const other = {...input,version:0,id:"other",meta:{source:"registered"},size:10};
  const search = {...other,kind:"search",id:"search",name:"search.txt",meta:{source:"upload"}};
  await page.route("**/work/data", r=>r.fulfill({json:[other,search]}));
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+"#jobs");
  const control = page.locator("#job-input-version");
  await expect(control).toHaveAttribute("value","other");
  await expect(button(page,"上一项")).toBeDisabled();
  await button(page,"下一项").click();
  await expect(control).toHaveAttribute("value","search");
  await chooseOption(control,"other");
  await expect(control).toContainText("需核对格式");
  await button(page,"下一项").click();
  await expect(control).toHaveAttribute("value","");
  await expect(button(page,"核对作业")).toBeDisabled();
  await button(page,"性能实验").click();
  await button(page,"新建实验").click();
  await expect(page.getByLabel("电商搜索热词输入文件")).toHaveAttribute("value","search");
  await page.locator(".exp-choices label").filter({hasText:"访问日志分析"}).click();
  await expect(page.getByLabel("访问日志分析输入文件")).toHaveAttribute("value","");
  expect(writes).toEqual([]);
});
