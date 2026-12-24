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
  await expect(check.locator(".exp-input-check summary")).toBeVisible({timeout:15000});
  expect(await check.innerText()).not.toMatch(/AM|512 MB|768 MB|1536 MB/);
  if(limited) {
    await expect(check).toContainText("可能需要排队");
    await check.getByText("查看原因").click();
    await expect(check.getByText(/队列的 AM 内存上限/)).toBeVisible();
    expect(await check.innerText()).toContain(mb + " MB");
  } else await expect(check.locator(".exp-queue-warning")).toHaveCount(0);
  await check.locator(".exp-input-check summary").click();
  await expect(check).toContainText("40,000");
  await expect(check).toContainText("10,000");
  await page.getByRole("button",{name:"确认启动 · 运行 4 次作业"}).click();
  await expect(page.locator(".live-job").first()).toContainText(/运行中/, {timeout:80000});
  if(limited) {
    const reason = page.locator(".live-job .exp-reason");
    await expect(reason).toBeVisible({timeout:110000});
    expect(await reason.innerText()).not.toContain("AM");
    await reason.locator("summary").click();
    expect(await reason.innerText()).toContain("AM");
  }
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
  expect(await facts.innerText()).not.toContain("AM");
  const env = page.locator(".env-status");
  expect(await env.innerText()).not.toContain("AM");
  await env.locator("summary").click();
  expect(await env.innerText()).toContain(mb + " MB");
  expect(await env.innerText()).toContain(limited ? "0 / 1" : "1 / 1");
  if (limited) expect(await env.innerText()).toContain("AM 资源受限");
  await page.setViewportSize({width:390,height:844});
  await expect.poll(() => facts.evaluate(x=>x.scrollWidth-x.clientWidth)).toBeLessThanOrEqual(1);
  await page.goto(url.origin + "/?experiment=" + id + "#experiments");
  await expect(page.getByRole("button",{name:"性能分析",exact:true})).toBeVisible();
  await expect(notice).not.toBeVisible();
  expect(errors).toEqual([]);
});
