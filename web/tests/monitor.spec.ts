import { test, expect } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const entry = pathToFileURL(resolve("dist/index.html")).href;
test.beforeEach(async ({ page }) => {
  await page.goto(entry);
  await expect(page.locator("h1")).toHaveText("集群概览");
});
test("按队列定位等待应用，保留筛选与模拟来源", async ({ page }) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("设置").click();
  await page.getByLabel("模拟场景").selectOption("pressure");
  await button("前往概览").click();
  const queue = page.locator(".queueList button").first();
  await expect(queue).toContainText("24 / 24 GiB");
  await queue.click();
  await expect(page.locator("dialog")).toContainText("等待应用3");
  await button("查看等待应用").click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("searchbox").fill("sku");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await button("SkuSummary").click();
  await expect(page.locator("dialog")).toContainText("6 GiB");
  await expect(page.locator("dialog")).toContainText("0 GiB · 0 vCore");
  await page.keyboard.press("Escape");
  await expect(button("SkuSummary")).toBeFocused();
  await button("切换主题").click();
  await button("English").click();
  await expect(page.getByRole("searchbox")).toHaveValue("sku");
  await button("Clear filters").click();
  await expect(page.locator("tbody tr")).toHaveCount(11);
  await button("Nodes").click();
  await button("worker-04").click();
  await expect(page.locator("dialog")).toContainText(
    "Not reported by this cluster",
  );
  await page.keyboard.press("Escape");
  await button("Queues").click();
  await expect(page.locator(".cluster")).toContainText("Mock data");
  await expect(page.locator("tbody tr")).toHaveCount(3);
});
test("模拟过期与离线、恢复、空闲，键盘和数据表核对", async ({ page }) => {
  const menu = page.getByLabel("模拟场景");
  await menu.selectOption("pressure");
  const stamp = await page.locator(".timestamp").innerText();
  await menu.selectOption("stale");
  await expect(page.getByRole("alert")).toContainText("连续 3 次");
  await expect(page.locator(".timestamp")).toHaveText(stamp);
  await expect(page.locator(".capacity")).toContainText("32");
  await menu.selectOption("offline");
  await expect(page.locator(".metrics")).toHaveCount(0);
  await page.getByText("恢复模拟连接").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByText("5m", { exact: true }).click();
  await page.locator("#plot").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#plot")).toHaveAttribute(
    "aria-valuetext",
    /14:29:00/,
  );
  await page.getByRole("button", { name: "数据表" }).click();
  await expect(page.locator("dialog tbody tr")).toHaveCount(6);
  await page.keyboard.press("Escape");
  await menu.selectOption("stale");
  await expect(page.locator("#plot")).toHaveAttribute("aria-valuemax", "5");
  await menu.selectOption("idle");
  await expect(page.locator(".empty")).toContainText("当前时段暂无应用");
  await expect(page.locator(".capacity")).toContainText("0 / 40 GiB");
});
test("启用动效时能拖动导航、切换玻璃预设和关闭面板", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const buttons = page.locator("#workspace nav button");
  await buttons.first().dragTo(buttons.nth(3));
  await expect(page.locator("#workspace h1")).toHaveText("队列监控");
  await expect(page.locator(".outgoing")).toHaveCount(0);
  await page.locator("#tune").click();
  await expect(page.locator("#inspector")).not.toHaveAttribute(
    "data-flow",
    "opening",
  );
  await expect(page.locator(".controls input")).toHaveCount(11);
  if (await page.locator(".controls input").first().isEnabled()) {
    await page.getByText("清透", { exact: true }).click();
    await expect(page.getByLabel("磨砂模糊", { exact: true })).toHaveValue("0");
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#inspector")).toBeHidden();
});
test("窄屏和桌面双语布局", async ({ page }) => {
  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    for (const lang of ["zh-CN", "en"]) {
      if ((await page.locator("html").getAttribute("lang")) !== lang)
        await page.locator(".appearance button").last().click();
      for (let i = 0; i < 5; i++) {
        await page.locator("nav button").nth(i).click();
        expect(
          await page.evaluate(() => document.body.scrollWidth <= innerWidth),
          width + " " + lang + " " + i,
        ).toBeTruthy();
        await expect(page.locator(".cluster")).toContainText(
          lang === "en" ? "Mock data" : "模拟数据",
        );
      }
    }
  }
});
