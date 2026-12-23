import { test, expect } from "@playwright/test";

// Explicit opt-in: starts one already reviewed two-job plan in an isolated lab.
test("三节点实验 · 预估、真实运行、结束提示与回读", async ({ page }) => {
  const { YARNPILOT_LAB, YP_START_PAIR: id, YP_AM_MB: mb } = process.env;
  test.skip(!YARNPILOT_LAB || !id || !mb, "需指定隔离实验及 AM 配额");
  test.setTimeout(210000);
  const url = new URL(YARNPILOT_LAB!);
  expect(["localhost","127.0.0.1"]).toContain(url.hostname);
  expect(id).toMatch(/^[a-f0-9]{32}$/);
  expect(["768","1536"]).toContain(mb);
  const limited = mb === "768";
  const errors: string[] = [];
  page.on("pageerror", e=> errors.push(e.message));
  await page.goto(url.origin + "/?experiment=" + id + "#experiments");
  const check = page.locator(".exp-capacity");
  await expect(check).toContainText(mb + " MB", {timeout:15000});
  await expect(check).toContainText(limited ? "可能需要排队" : "可容纳计划申请");
  await check.locator("summary").click();
  await expect(check).toContainText("40,000");
  await expect(check).toContainText("10,000");
  await page.getByRole("button",{name:"确认启动 · 4 个作业"}).click();
  await expect(page.locator(".live-job").first()).toContainText(/运行中/, {timeout:80000});
  if(limited) await expect(page.locator(".exp-live")).toContainText("YARN 报告 AM", {timeout:110000});
  else await expect(page.locator(".live-job").filter({hasText:"运行中"})).toHaveCount(2, {timeout:110000});
  await expect(page.getByRole("button",{name:"性能分析",exact:true})).toBeVisible({timeout:80000});
  const notice = page.locator("dialog.exp-notice");
  if (limited) {
    await expect(notice).toBeVisible();
    await notice.getByRole("button").click();
  }
  await expect(notice).not.toBeVisible();
  await page.getByRole("button",{name:"性能分析",exact:true}).click();
  const facts = page.locator(".exp-facts");
  await expect(facts).toContainText("4 / 4");
  await expect(facts).toContainText(mb + " MB");
  await expect(facts).toContainText(limited ? "0 / 1" : "1 / 1");
  if (limited) await expect(facts).toContainText("AM 资源受限");
  await page.setViewportSize({width:390,height:844});
  await expect.poll(() => facts.evaluate(x=>x.scrollWidth-x.clientWidth)).toBeLessThanOrEqual(1);
  await page.goto(url.origin + "/?experiment=" + id + "#experiments");
  await expect(page.getByRole("button",{name:"性能分析",exact:true})).toBeVisible();
  await expect(notice).not.toBeVisible();
  expect(errors).toEqual([]);
});
