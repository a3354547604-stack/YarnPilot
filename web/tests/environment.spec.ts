import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";

// Read existing isolated lab records. No intercepts, new jobs or changes to server settings.
const base = process.env.YARNPILOT_LAB;
for (const [grade, id, theme, count] of [
  ["COMPARABLE", process.env.YARNPILOT_ENV_ACCEPTED, "tide", 6],
  ["OBSERVATION", process.env.YARNPILOT_ENV_OBSERVED, "alpine", 2],
] as const) {
  test(`真实实验环境证据与离线报告 · ${grade}`, async ({ page }) => {
    test.skip(!base || !id, "需要指定独立实例和对应实验 ID");
    const url = new URL(base!);
    expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
    await page.addInitScript((name) => localStorage.setItem("yarnpilot.workspace.v1", name), theme);
    await page.goto(`${url.origin}/?experiment=${encodeURIComponent(id!)}&view=analysis#experiments`);
    const panel = page.locator(".env-status");
    await panel.locator("summary").click();
    await expect(panel.locator(".env-round")).toHaveCount(count);
    await expect(panel).toContainText(grade === "COMPARABLE" ? "各轮起点与运行检查通过" : "集群提交数量与本轮应用数不符");
    await page.locator(".rep-open").click();
    for (const format of ["JSON", "CSV", "HTML"]) {
      const download = page.waitForEvent("download");
      await page.locator(".rep-files button").filter({ hasText: format }).click();
      const data = await readFile(await (await download).path(), "utf8");
      if (format === "JSON") {
        const report = JSON.parse(data).current;
        expect(report.validation.grade).toBe(grade);
        expect(report.rounds).toHaveLength(count);
        expect(report.rounds.every((r: { environment: { stable: number } }) => r.environment.stable === 3)).toBe(true);
        if (grade === "OBSERVATION") expect(report.summary.speedup).toBeNull();
        else expect(report.summary.speedup).toBeGreaterThan(0);
      } else if (format === "CSV") {
        expect(data).toContain("environment_wait_ms");
        expect(data).toContain(grade);
      } else {
        expect(data).toContain("启动后重叠");
        if (grade === "OBSERVATION") {
          expect(data).toContain("证据不足，无法比较");
          expect(data).not.toMatch(/加速比\s*\d/);
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("复测降幅略低于门槛时不显示成达标", async ({ page }) => {
  const experiment = process.env.YARNPILOT_ENV_ACCEPTED;
  const optimization = process.env.YARNPILOT_ENV_NEAR_MISS;
  test.skip(!base || !experiment || !optimization, "需预置 5% 门槛下的临界复测");
  const url = new URL(base!);
  expect(["127.0.0.1", "localhost"]).toContain(url.hostname);
  url.search = new URLSearchParams({ experiment: experiment!, view: "optimize", optimization: optimization! }).toString();
  url.hash = "experiments";
  await page.goto(url.href);
  await expect(page.locator("main")).toContainText("本次保留基线");
  await expect(page.locator("main")).toContainText(/复测耗时降幅\s*\+4\.9\d{3}%/);
});
