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
  const side = page.locator(".live-work section").last();
  const button = (name: RegExp) => page.getByRole("button", { name });
  await page.goto(url.origin + "/#data");
  await expect(button(/刷新文件|Refresh files/)).toBeEnabled({
    timeout: 30000,
  });
  const add = button(/添加输入文件|Add an input file/);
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
  await expect(side.locator(".input-expected")).toContainText(
    /预期结果|Expected output/,
  );
  await expect(side.locator(".input-expected")).toContainText(
    /单词总数 3|Total words 3/,
  );
  const metadata = side.locator(".file-meta");
  const digest = metadata.locator(".run-source code");
  await expect(digest).toBeHidden();
  await metadata.locator("summary").click();
  await expect(digest).toHaveText(sha);
  await expect(metadata.locator(".run-identifier code")).toContainText(
    "/inputs/",
  );
  await button(/在 HDFS 中定位|Locate in HDFS/).click();
  const located = page.locator(".directory .dir-entry[aria-current=true]");
  await expect(located.locator("b")).toHaveText(name + " · v1", {
    timeout: 15000,
  });
  await expect(located.locator("code")).toHaveText(
    (await metadata.locator(".run-identifier code").innerText())
      .split("/")
      .at(-2)!,
  );
  await button(/关闭目录|Close directory/).click();
  await button(/浏览目录|^Browse$/).click();
  await page
    .locator(".dir-entry")
    .filter({ hasText: "inputs" })
    .click({ timeout: 15000 });
  await expect(page.getByLabel(/当前目录|Current directory/)).toHaveText(
    "/inputs",
    {
      timeout: 15000,
    },
  );
  await expect(page.locator(".directory .dir-entry").first()).toBeVisible({
    timeout: 15000,
  });
  await button(/关闭目录|Close directory/).click();
  await expect(button(/浏览目录|^Browse$/)).toBeFocused();
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { name: /下载原文件|Download/ }).click();
  const input = await downloading;
  expect(await readFile(await input.path())).toEqual(sample);
  await side.locator(".run-with button").first().click();
  await expect(page.locator("#job-input-version")).toContainText(name, {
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
