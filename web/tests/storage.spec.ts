import { test, expect } from "@playwright/test";
import { chooseOption } from "./choose";

const base = process.env.YARNPILOT_LAB;
const run = process.env.YARNPILOT_LAB_STORAGE_RUN;
test.skip(!base || !run, "需要独立服务、成功的词频运行和中断上传样本");
test("真实盘点只读，窄屏、输出筛选与运行详情往返", async ({ page }) => {
  test.setTimeout(75000);
  const url = new URL(base!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  const changes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/v1/work/") && r.method() !== "GET")
      changes.push(r.method());
  });
  await page.goto(url.origin + "/#data");
  const open = () =>
    page.getByRole("button", { name: /存储用量|^Storage usage$/ }).click();
  await open();
  const panel = page.locator(".si");
  await expect(panel.locator(".si-main strong")).toHaveText(/\d+.*B/, {
    timeout: 20000,
  });
  await expect(panel.locator(".si-hero")).not.toContainText(/集群剩余|Cluster free/);
  const cluster=panel.locator(".si-cluster");
  await cluster.locator("summary").click();
  await expect(cluster).toContainText(/重复计算|more than once/);
  const tabs = panel.locator(".si-tabs button");
  await expect(tabs.nth(1)).toContainText(/临时文件|Temp files/);
  await tabs.nth(1).click();
  const local = panel
    .locator(".si-item")
    .filter({ hasText: /未完成的本机上传|Interrupted local upload/ })
    .first();
  await local.locator("summary").click();
  await expect(local.locator("code").first()).toContainText(".part");
  await expect(
    panel.getByRole("button", { name: /删除|清理|解锁|Delete|Clean|Unlock/ }),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of [0, 1, 2]) {
    await tabs.nth(tab).click();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
  }
  const rows = panel.locator(".si-output");
  await chooseOption(panel.locator(".glass-select").first(), "jobs");
  await expect(rows.first()).toBeVisible();
  await panel.getByRole("searchbox").fill("impossible-query-zz");
  await expect(rows).toHaveCount(0);
  await panel.getByRole("searchbox").fill("访问词频汇总");
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /运行记录|View run/ }).click();
  await expect(page).toHaveURL(new RegExp("run=" + run + "#runs"));
  await page
    .getByRole("button", { name: /查看输出目录|Browse output directory/ })
    .click();
  await expect(
    page.locator(".input-list").getByText("part-r-00000").first(),
  ).toBeVisible({ timeout: 20000 });
  expect(changes).toEqual([]);
});
