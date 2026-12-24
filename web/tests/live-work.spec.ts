import { chooseOption } from "./choose";
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

// This opt-in test publishes a small file and submits one real job to an isolated workspace.
const base = process.env.YARNPILOT_LAB;
test.skip(!base, "仅在指定隔离实验服务后提交真实作业");
test("真实 HDFS 上传、词频提交、应用跟踪和刷新恢复", async ({ page }) => {
  test.setTimeout(175000);
  const url = new URL(base!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const side = page.locator(".fh-detail,.live-work section").last();
  const button = (name: RegExp) => page.getByRole("button", { name });
  await page.goto(url.origin + "/#data");
  await expect(button(/刷新文件|Refresh files/)).toBeEnabled({
    timeout: 30000,
  });
  const add = button(/上传文件|Upload$/);
  if (await add.isVisible()) await add.click();
  const name = "web-" + Date.now() + ".txt";
  const sample = Buffer.from("blue blue\ngreen\n");
  const sha = createHash("sha256").update(sample).digest("hex");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name, buffer: sample, mimeType: "text/plain" });
  await button(/上传至 HDFS|Upload to HDFS/).click();
  await expect(side.locator("h2")).toHaveText(name, { timeout: 20000 });
  await expect(side.locator("pre")).toHaveText("blue blue\ngreen", {
    timeout: 15000,
  });
  const metadata = side.locator(".file-meta");
  await expect(side.locator(".fh-location code")).toContainText(
    "/inputs/" + name,
  );
  await metadata.locator("summary").click();
  await expect(metadata).toContainText(sha);
  const listing = await page.request.get(
    url.origin + "/api/v1/work/data/browse?path=inputs",
  );
  expect(
    (await listing.json()).some(
      (e: { name: string; folder: boolean }) => !e.folder && e.name === name,
    ),
  ).toBe(true);
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: /下载|Download/ }).click();
  const input = await downloading;
  expect(await readFile(await input.path())).toEqual(sample);
  const list = page.locator(".input-list button");
  const renamed = name.replace(".txt", "-renamed.txt");
  const before = await list.count();
  const summary = await page.locator(".fh-crumb small").textContent();
  await button(/文件操作|File actions/).click();
  await button(/重命名|Rename/).click();
  await page.getByLabel(/新文件名|New name/).fill(renamed);
  await button(/保存名称|Save name/).click();
  await expect(side.locator("h2")).toHaveText(renamed, { timeout: 25000 });
  await expect(list).toHaveCount(before);
  await expect(list.filter({ hasText: name })).toHaveCount(0);
  await expect(list.filter({ hasText: renamed })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator(".fh-crumb small")).toHaveText(summary!);
  await button(/用于作业|Use for job/).click();
  await expect(page.locator("#job-input-version")).toContainText(renamed, {
    timeout: 18000,
  });
  await page.locator(".live-work input").first().fill("Web · WordCount");
  await button(/核对作业|Review job/).click();
  await expect(side.locator(".review")).toContainText(sha, { timeout: 15000 });
  await button(/确认提交到 YARN|Submit to YARN/).click();
  await expect(side.locator("h2")).toHaveText("Web · WordCount", {
    timeout: 12000,
  });
  await expect(side.locator(".run-source a")).toHaveCount(1, {
    timeout: 45000,
  });
  await expect(
    side.getByRole("button", { name: /复制应用 ID|Copy application ID/ }),
  ).toBeVisible();
  const link = await side.locator(".run-source a").getAttribute("href");
  expect(link).toMatch(/cluster\/app\/application_\d+_\d+/);
  await expect(side.locator("tbody td")).toHaveText(
    ["blue", "2", "green", "1"],
    { timeout: 65000 },
  );
  await expect(side).toContainText(/单词总数 3|Total words 3/);
  await chooseOption(page.locator(".run-filters .glass-select"), "MANUAL");
  await expect(side.locator("h2")).toHaveText("Web · WordCount");
  const run = new URL(page.url()).searchParams.get("run");
  expect(run).toMatch(/^[a-f0-9]{32}$/);
  await page.reload();
  await expect(side.locator(".run-source a")).toHaveAttribute("href", link!, {
    timeout: 14000,
  });
  await expect(side.locator("tbody td")).toHaveText([
    "blue",
    "2",
    "green",
    "1",
  ]);
  await side.locator(".run-timing > summary").click();
  await expect(side.locator(".run-timing")).toContainText(/Map 任务累计|Map task sum/);
  await expect(side.locator(".run-timing dd").nth(1)).toHaveText(/[0-9]+ (ms|s)$/);
  await side.locator("summary").last().click();
  await expect(side.locator("pre")).toContainText("YP_JOB");
  const saving = page.waitForEvent("download");
  await side.getByRole("link", { name: /CSV/ }).click();
  const csv = await saving;
  expect(await readFile(await csv.path(), "utf8")).toContain('"blue","2"');
  // A real RM response must link back to this exact recorded run.
  await page.goto(url.origin + "/#applications");
  const search = page.getByRole("searchbox");
  const appId = link!.split("/").pop()!;
  await search.fill(appId);
  const app = page.locator(".listing .app").first();
  await expect(app).toHaveText("Web · WordCount", { timeout: 18000 });
  await app.click();
  await expect(page.locator("dialog")).toContainText("yp-" + run);
  await page
    .getByRole("link", { name: /查看作业运行记录|View job run/ })
    .click();
  await expect(page).toHaveURL(url.origin + "/?run=" + run + "#runs");
  await expect(side.locator(".run-source a")).toHaveAttribute("href", link!);
  await page.goBack();
  await expect(search).toHaveValue(appId);
  expect(errors).toEqual([]);
  console.log("Run", run, "YARN", link);
});

test("只读文本误选订单后能改用词频和搜索模板", async ({ page }) => {
  const file = process.env.YARNPILOT_LAB_READONLY;
  test.skip(!file, "需在独立 inputs 下预置尚未使用的 UTF-8 测试文件");
  test.setTimeout(100000);
  const origin = new URL(base!).origin;
  expect(["127.0.0.1", "localhost"]).toContain(new URL(base!).hostname);
  const use = page.getByRole("button", { name: /用于作业|Use for job/ });
  const menu = page.locator(".fh-menu button");
  await page.goto(origin + "/#data");
  await page.locator(".input-list button").filter({ hasText: file! }).click();
  await use.click();
  await menu.filter({ hasText: /商品销售额统计|Category sales/ }).click();
  await expect(page.getByRole("alert")).toContainText("INVALID_INPUT", {
    timeout: 25000,
  });
  await expect(page.locator(".fh-detail h2")).toHaveText(file!);
  if (!(await menu.first().isVisible())) await use.click();
  await menu.filter({ hasText: /通用词频统计|Word count/ }).click();
  await expect(page.locator("#job-input-version")).toContainText(file!, {
    timeout: 26000,
  });
  await page.goto(origin + "/#data");
  await page.locator(".input-list button").filter({ hasText: file! }).click();
  await use.click();
  await menu.filter({ hasText: /电商搜索热词|Search terms/ }).click();
  await expect(page.locator("#job-input-version")).toContainText(file!, {
    timeout: 20000,
  });
  await page.getByRole("button", { name: /核对作业|Review job/ }).click();
  await expect(page.locator(".review")).toBeVisible({ timeout: 20000 });
});

test("真实大目录按页读取、排序和返回", async ({ page }) => {
  test.skip(!process.env.YARNPILOT_LAB_SCALE, "需预置 outputs/jobs/scale 万文件目录");
  test.setTimeout(90000);
  const url = new URL(base!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  await page.goto(url.origin + "/#data");
  const button = (name: RegExp) => page.getByRole("button", {name});
  const files = page.locator(".input-list button b");
  if (!await page.locator(".fh-tree").isVisible()) await button(/^(目录树|Folder tree)$/).click();
  await button(/^(打开目录|Open folder) outputs$/).click();
  for (const name of ["jobs", "scale"]) {
    await page.locator(".input-list").getByText(name, { exact:true }).click();
  }
  await expect(files).toHaveCount(200, {timeout:20000});
  const first = await files.allTextContents();
  await button(/按名称排序|Sort by name/).click();
  const sorted = await files.allTextContents();
  expect(sorted).toEqual([...sorted].sort((a,b)=>a.localeCompare(b)));
  await button(/下一页|Next/).click();
  await expect(files).toHaveCount(200, {timeout:20000});
  const second = await files.allTextContents();
  expect(new Set([...first, ...second]).size).toBe(400);
  await page.locator(".fh-search input").fill(second[0]);
  await expect(files.first()).toHaveText(second[0]);
  await page.locator(".fh-search input").clear();
  await button(/上一页|Previous/).click();
  await expect(files).toHaveText(sorted, {timeout:20000});
});

test("真实实验报告可追到单次作业耗时", async ({ page }) => {
  const id = process.env.YARNPILOT_LAB_TIMING;
  test.skip(!id, "需已完成且输出核对通过的串行、并行实验");
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  const url = new URL(base!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  await page.goto(url.origin + "/?experiment=" + id + "&view=analysis#experiments");
  await page.locator(".an-evidence summary").click();
  const rows = page.locator(".an-evidence-row");
  await expect(rows).toHaveCount(4);
  for (const row of await rows.all()) {
    await expect(row).toContainText(/YARN [0-9.]+ s/);
  }
  await rows.first().locator("a").first().click();
  await page.locator(".run-timing > summary").click();
  const panel = page.locator(".run-timing");
  await expect(panel).toContainText(/整批作业共享|Shared batch input/);
  await expect(panel).toContainText(/Map 任务累计|Map task sum/);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => panel.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});
