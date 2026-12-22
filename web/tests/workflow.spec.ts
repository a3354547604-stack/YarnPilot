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

test("拖入、换名和取消只作用于本地，非法文本不发送，确认上传才写入新版本", async ({
  page,
}) => {
  const { writes, files } = await setup(page);
  await page.goto(origin + "#data");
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
  expect(writes).toEqual(["data"]);
  expect(files[0].name).toEqual("明细-2.txt");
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
  await button(page, "添加输入文件").click();
  await page.locator("input[type=file]").setInputFiles(file);
  await button(page, "上传至 HDFS").click();
  await expect(
    page.getByRole("status").filter({ hasText: "已写入 HDFS" }),
  ).toContainText("v2 已写入");
  await expect(button(page, "上传至 HDFS")).toBeHidden();
  await expect(button(page, "添加输入文件")).toBeFocused();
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

test("工作区把路径、错误和空目录分开，回到上级后忽略子目录迟到的结果", async ({
  page,
}) => {
  const { writes } = await setup(page);
  const calls: string[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((done) => {
    release = done;
  });
  const entry = {
    name: "inputs",
    folder: true,
    permission: "rw-",
    modified: 0,
  };
  await page.route("**/work/data/browse?*", async (route) => {
    const path = new URL(route.request().url()).searchParams.get("path")!;
    calls.push(path);
    if (!path) return route.fulfill({ json: [entry] });
    if (calls.length === 2)
      return route.fulfill({ status: 503, json: { code: "UNREACHABLE" } });
    if (calls.length === 3) return route.fulfill({ json: [] });
    await delayed;
    return route.fulfill({ json: [{ ...entry, name: "outdated" }] });
  });
  await page.goto(origin + "#data");
  await button(page, "浏览目录").click();
  const directory = page.locator(".directory");
  const folder = directory.locator(".dir-entry");
  const path = directory.getByLabel("当前目录");
  await expect(directory.getByLabel("工作区根地址")).toHaveText(
    "hdfs://test/work",
  );
  await folder.click();
  await expect(path).toHaveText("/inputs");
  await expect(directory.getByRole("alert")).toBeVisible();
  await expect(directory).not.toContainText("目录为空");
  await expect(folder).toHaveCount(0);
  await button(page, "重新读取目录").click();
  await expect(directory.getByRole("status")).toHaveText("此目录为空");
  await expect(directory.getByText(/目录为空/)).toHaveCount(1);
  await button(page, "上级").click();
  const late = page.waitForResponse((r) =>
    r.url().endsWith("/browse?path=inputs"),
  );
  await folder.click();
  await expect(path).toHaveText("/inputs");
  await button(page, "上级").click();
  await expect(folder).toContainText("inputs");
  release();
  await (await late).finished();
  await expect(path).toHaveText("/");
  await expect(folder).toContainText("inputs");
  expect(calls).toEqual(["", "inputs", "inputs", "", "inputs", ""]);
  expect(writes).toEqual([]);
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

test("目录与上传浮窗不撑高输入栏，关闭后保留文件、筛选、焦点和上传草稿", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  for (let n = 0; n < 7; n++)
    files.push({ ...input, id: "file" + n, name: "counts-" + n + ".txt" });
  const entries = Array.from({ length: 52 }, (_, i) => ({
    name: "entry-" + i + "-".repeat(55),
    permission: "rwxr-xr-x",
    modified: 0,
    folder: true,
  }));
  await page.route("**/work/data/browse?*", (route) =>
    route.fulfill({ json: entries }),
  );
  await page.goto(origin + "#data");
  const browse = button(page, "浏览目录"),
    add = button(page, "添加输入文件");
  const list = page.locator(".input-list"),
    panel = page.locator(".studio-grid section").first();
  const modal = page.getByRole("dialog", { name: "HDFS 工作区" });
  const search = page.getByLabel("搜索输入版本");
  await search.fill("counts-");
  await list.locator("button").nth(1).click();
  await expect(page.locator(".file-preview pre")).toBeVisible();
  await add.click();
  await page.locator("dialog.add-input input[type=file]").setInputFiles(file);
  await page.getByLabel("HDFS 文件名").fill("未提交.txt");
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  for (const [width, height] of [
    [1158, 894],
    [375, 720],
    [568, 320],
  ]) {
    await page.setViewportSize({ width, height });
    await browse.scrollIntoViewIfNeeded();
    const box = async () => [
      await panel.boundingBox(),
      await list.boundingBox(),
      await page.locator(".file-preview").boundingBox(),
    ];
    const before = await box();
    await browse.click();
    await expect(modal.locator(".dir-entry")).toHaveCount(entries.length);
    expect(await box()).toEqual(before);
    const size = (await modal.boundingBox())!;
    expect(size.height + size.y).toBeLessThanOrEqual(height);
    expect(size.width + size.x).toBeLessThanOrEqual(width);
    expect(
      await modal.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    const body = modal.locator(".directory-body");
    await body.evaluate((el) => (el.scrollTop = el.scrollHeight));
    expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await expect(
      modal.getByRole("button", { name: "关闭目录" }),
    ).toBeInViewport();
    if (width === 375) await page.mouse.click(3, 3);
    else await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(browse).toBeFocused();
    expect(await box()).toEqual(before);
    await expect(search).toHaveValue("counts-");
    await expect(list.locator("[aria-pressed=true]")).toContainText(
      "counts-1.txt",
    );
  }
  await add.click();
  await expect(page.getByLabel("HDFS 文件名")).toHaveValue("未提交.txt");
  await expect(button(page, "上传至 HDFS")).toBeEnabled();
  expect(writes).toEqual([]);
});

test("按版本定位 HDFS，过滤不影响同名文件映射，目录失效时不替用户选择", async ({
  page,
}) => {
  const { files, writes } = await setup(page);
  const earlier = "a".repeat(32),
    chosen = "b".repeat(32),
    unknown = "c".repeat(32);
  const current = {
    ...input,
    id: chosen,
    version: 4,
    seed: 51,
    expected: { wordcount: { units: 2, invalid: 0, cents: 0 } },
  };
  files.push({ ...input, id: earlier }, current);
  const entry = (name: string, folder = true) => ({
    name,
    folder,
    permission: "rwxr-xr-x",
    modified: 0,
    bytes: 16,
  });
  let missing = false;
  const paths: string[] = [];
  await page.route("**/work/data/browse?*", (r) => {
    const path = new URL(r.request().url()).searchParams.get("path")!;
    paths.push(path);
    const dirs: Record<string, ReturnType<typeof entry>[]> = {
      "": [entry("inputs"), entry("runs")],
      inputs: [entry(earlier), entry(unknown), entry(chosen, !missing)],
      runs: [entry(chosen)],
      ["inputs/" + chosen]: [entry("data", false)],
    };
    return r.fulfill({ json: dirs[path] });
  });
  await page.route("**/work/data/" + chosen, (r) =>
    r.fulfill({
      json: {
        path: "/work/inputs/" + chosen + "/data",
        sha: "abc123",
        text: "blue blue",
      },
    }),
  );
  await page.goto(origin + "#data");
  const search = page.getByLabel("搜索输入版本");
  await search.fill(chosen);
  const chosenButton = page.locator(".input-list button");
  await expect(chosenButton).toHaveCount(1);
  await expect(chosenButton).toContainText("实验生成");
  await chosenButton.click();
  await expect(page.locator(".input-location code")).toHaveText(
    "inputs / bbbbbbbb…bbbb / data",
  );
  await expect(
    page.locator(".file-preview + .run-with .input-expected"),
  ).toContainText("单词总数 2");
  const locate = button(page, "在 HDFS 中定位");
  await locate.click();
  const rows = page.locator(".directory .dir-entry");
  const marked = page.locator(".directory [aria-current=true]");
  await expect(rows.locator("b")).toHaveText([
    "counts.txt · v4",
    "counts.txt · v3",
    unknown,
  ]);
  await expect(marked.locator("code")).toHaveText(chosen);
  await expect(rows.first()).toHaveAttribute("aria-current", "true");
  await marked.click();
  await expect(rows.locator("b")).toHaveText(["data"]);
  await expect(rows).toBeDisabled();
  await expect(page.getByLabel("当前目录")).toHaveText("/inputs/" + chosen);
  await button(page, "上级").click();
  await expect(marked).toBeVisible();
  missing = true;
  await button(page, "刷新目录").click();
  await expect(page.locator(".directory [role=status]")).toContainText(
    "counts.txt · v4",
  );
  await expect(marked).toHaveCount(0);
  await expect(rows.last().locator("b")).toHaveText(chosen);
  await button(page, "上级").click();
  await rows.filter({ hasText: "runs" }).click();
  await expect(rows.locator("b")).toHaveText([chosen]);
  await page.keyboard.press("Escape");
  await expect(locate).toBeFocused();
  await expect(search).toHaveValue(chosen);
  await expect(chosenButton).toHaveAttribute("aria-pressed", "true");
  expect(paths).toEqual([
    "inputs",
    "inputs/" + chosen,
    "inputs",
    "inputs",
    "",
    "runs",
  ]);
  expect(writes).toEqual([]);
});

test("双模板预期结果各自对应配置入口，窄屏不溢出且不直接提交", async ({
  page,
}) => {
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
  const actions = page.locator(".run-with");
  await expect(actions).toHaveCount(2);
  await expect(actions.first()).toContainText("¥12.34");
  await expect(actions.last()).toContainText("跳过行数 1");
  for (const width of [1158, 820, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    expect((await actions.first().boundingBox())!.y).toBeGreaterThan(
      (await page.locator(".file-preview").boundingBox())!.y,
    );
  }
  await actions.last().getByRole("button").click();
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
  const { writes, files } = await setup(page);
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
  await expect(page.getByText("正在读取 HDFS 输入版本…")).toBeVisible();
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
  await page.route("**/work/data", (r) => {
    reads++;
    return r.fallback();
  });
  await page.route("**/work/data/file", async (r) => {
    await new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    await r.fulfill({
      json: { text: "first-only", path: "/file", sha: "abc123" },
    });
  });
  await page.route("**/work/data/other", (r) =>
    r.fulfill({ json: { text: "second-only", path: "/other", sha: "abc123" } }),
  );
  await page.route("**/work/data/third", (r) =>
    ++attempts === 1
      ? r.fulfill({ status: 503, json: { code: "UNREACHABLE" } })
      : r.fulfill({
          json: { text: "third-only", path: "/third", sha: "abc123" },
        }),
  );
  await page.goto(origin + "#data");
  await expect.poll(() => typeof finishFirst).toBe("function");
  const items = page.locator(".input-list button");
  await items.nth(1).click();
  const preview = page.locator(".file-preview pre");
  await expect(preview).toHaveText("second-only");
  const late = page.waitForResponse("**/work/data/file");
  finishFirst();
  await late;
  await expect(page.getByRole("link", { name: "下载原文件" })).toHaveAttribute(
    "href",
    /\/other\/file$/,
  );
  await expect(preview).toHaveText("second-only");
  await items.nth(2).click();
  await expect(button(page, "重新加载预览")).toBeVisible();
  await expect(button(page, "删除版本")).toHaveCount(0);
  await expect(page.locator(".run-with")).toHaveCount(0);
  await button(page, "重新加载预览").click();
  await expect(preview).toHaveText("third-only");
  expect(reads).toBe(1);
  const search = page.getByLabel("搜索输入版本");
  await search.fill("third");
  await page.locator(".run-with button").click();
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
    await expect(picked).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".file-preview pre")).toBeVisible();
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

test("删除已被引用的版本时，提示留在对应文件旁并保留其他版本的操作", async ({
  page,
}) => {
  const { files } = await setup(page);
  files.push(input, { ...input, id: "free", version: 4 });
  let deletes = 0;
  await page.route("**/work/data/file?confirm=file", (route) => {
    expect(route.request().method()).toBe("DELETE");
    deletes++;
    return route.fulfill({ status: 409, json: { code: "IN_USE" } });
  });
  await page.goto(origin + "#data");
  const pane = page.locator(".live-work section").last();
  await button(page, "删除版本").click();
  await button(page, "确认删除").click();
  await expect(pane.getByRole("alert")).toContainText("已有作业引用");
  await expect(
    page.locator(".live-work section").first().getByRole("alert"),
  ).toHaveCount(0);
  await expect(button(page, "删除版本")).toHaveCount(0);
  await page.locator(".input-list button").last().click();
  await expect(button(page, "删除版本")).toBeEnabled();
  await expect(pane.getByRole("alert")).toHaveCount(0);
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
  await expect(page.locator(".run-list")).toContainText("11111111");
  await expect(page.locator(".studio-count")).toHaveText("1 / 3");
  await page.addScriptTag({
    content:
      'Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async value=>{document.body.dataset.lastCopy=value}}})',
  });
  await page.getByText(/运行快照 ·/).click();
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
  await expect(page.locator(".run-with button")).toHaveCount(1);
  await expect(page.locator(".run-with")).toContainText("商品销售额统计");
  await expect(page.locator("dialog.add-input")).toBeHidden();
  await button(page, "添加输入文件").click();
  await expect(button(page, "上传至 HDFS")).toBeVisible();
  await button(page, "收起上传表单").click();
  await expect(page.locator("dialog.add-input")).toBeHidden();
  await button(page, "删除版本").click();
  await expect(page.locator(".notice")).toContainText("sales.csv · v3");
  const search = page.getByLabel("搜索输入版本");
  await search.fill("不存在");
  await expect(button(page, "确认删除")).toHaveCount(0);
  await expect(button(page, "删除版本")).toHaveCount(0);
  await search.fill("ABC123");
  await expect(button(page, "确认删除")).toHaveCount(0);
  await expect(button(page, "删除版本")).toBeVisible();
  await button(page, "删除版本").click();
  await expect(button(page, "取消")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "删除版本")).toBeFocused();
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
  await expect(page.getByLabel("队列", { exact: true })).toHaveValue(
    "root.old",
  );
  await expect(button(page, "核对作业")).toBeEnabled();
  expect(writes).toEqual([]);
});
