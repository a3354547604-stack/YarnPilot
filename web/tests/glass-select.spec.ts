import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { entry, reading, serveMonitor } from "./monitor-fixture";

test.beforeEach(async ({ page }) => {
  await serveMonitor(page, resolve("dist/index.html"));
});

test("数据格式保留原值直到确认，键盘选择不会提交表单", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET" && req.url().includes("/work/"))
      writes.push(req.url());
  });
  await page.goto(entry + "#data");
  await page.getByRole("button",{name:"上传文件",exact:true}).click();
  const format = page.getByRole("combobox", { name: "数据格式" });
  const list = page.getByRole("listbox");
  await format.press("Space");
  await expect(list).toBeVisible();
  await expect(format).toHaveAttribute(
    "aria-controls",
    (await list.getAttribute("id"))!,
  );
  await format.press("ArrowDown");
  await expect(format).toBeFocused();
  await expect(format).toHaveAttribute(
    "aria-activedescendant",
    (await list.getByRole("option", { name: "搜索记录" }).getAttribute("id"))!,
  );
  await expect(list.getByRole("option", { selected: true })).toHaveText(
    "词频文本",
  );
  await format.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(format).toHaveText("词频文本");
  await format.press("End");
  await format.press("Enter");
  await expect(format).toHaveText("订单 CSV");
  await format.press("Home");
  await format.press("Tab");
  await expect(list).toHaveCount(0);
  await expect(format).not.toBeFocused();
  await expect(format).toHaveText("订单 CSV");
  await page.locator("summary").filter({ hasText: "生成实验输入" }).click();
  const generator = page.getByRole("combobox", { name: "生成格式" });
  await generator.press("Home");
  await generator.press("Enter");
  await expect(generator).toHaveText("搜索记录");
  await expect(format).toHaveText("订单 CSV");
  expect(writes).toEqual([]);
  await page.goto(entry + "#jobs");
  await expect(page.getByText(/暂无此格式的输入/)).toBeVisible();
  await expect(page.locator("#job-input-version")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "添加输入", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "核对作业", exact: true }),
  ).toBeDisabled();
});

test("队列与状态互斥展开，支持前缀检索、恢复全部和点击外部关闭", async ({
  page,
}) => {
  await page.goto(entry + "#applications");
  const filters = page.locator(".filters").getByRole("combobox");
  const queue = filters.first(),
    state = filters.last(),
    list = page.getByRole("listbox");
  await queue.click();
  await state.click();
  await expect(queue).toHaveAttribute("aria-expanded", "false");
  await expect(state).toHaveAttribute("aria-expanded", "true");
  await expect(list).toHaveCount(1);
  await page.getByRole("searchbox").click();
  await expect(list).toHaveCount(0);
  await queue.press("p");
  await queue.press("r");
  await queue.press("Enter");
  await expect(queue).toHaveText("production");
  const heading = page.locator('[data-list="apps"] h2');
  await expect(heading).toHaveText(/· 8 \/ 11$/);
  await queue.click();
  await queue.press("Home");
  await queue.press("Enter");
  await expect(queue).toHaveAttribute("value", "");
  await expect(heading).toHaveText(/· 11$/);
  await expect(list).toHaveCount(0);
});

test("窗口下方空间不足时向上展开，窗口增高后跟随按钮", async ({ page }) => {
  await page.setViewportSize({ width: 1150, height: 830 });
  await page.goto(entry + "#data");
  await page.getByRole("button",{name:"上传文件",exact:true}).click();
  const format = page.getByRole("combobox", { name: "数据格式" });
  const list = page.getByRole("listbox");
  await expect(format).toBeVisible();
  // Anchor the dialog control near the bottom without letting the modal re-center on resize.
  await page.locator("dialog.add-input").evaluate(el=>{
    el.style.cssText="position:fixed;inset:500px auto auto 200px;margin:0;max-height:none;animation:none";
  });
  const field=(await format.boundingBox())!;
  await page.setViewportSize({width:1150,height:Math.ceil(field.y+field.height+45)});
  await format.click();
  await expect(list).toHaveAttribute("data-side", "top");
  await expect(list).toHaveCSS("animation-name", "none");
  const above = (await list.boundingBox())!;
  expect(above.y).toBeGreaterThanOrEqual(0);
  expect(above.y + above.height).toBeLessThan((await format.boundingBox())!.y);
  await page.setViewportSize({ width: 1150, height: 1300 });
  await expect(list).toHaveAttribute("data-side", "bottom");
  const below = (await list.boundingBox())!,
    trigger = (await format.boundingBox())!;
  expect(below.y).toBeGreaterThan(trigger.y + trigger.height);
  expect(below.y + below.height).toBeLessThan(1300);
});

test.describe("触屏窄屏", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 610 } });
  test("长队列名换行，列表可滚动到末项且不撑宽页面", async ({ page }) => {
    const sample = reading();
    const long = "root." + "analytics.".repeat(7);
    sample.summary.queues = Array.from({ length: 30 }, (_, i) => ({
      ...sample.summary.queues[0],
      name: long + i,
    }));
    await page.route("**/clusters/test/overview", (r) =>
      r.fulfill({ json: sample }),
    );
    await page.goto(entry + "#applications");
    const queue = page.locator(".filters").getByRole("combobox").first();
    const list = page.getByRole("listbox");
    await queue.tap();
    await expect(list).toBeVisible();
    await queue.press("End");
    await expect(list.getByRole("option").last()).toBeInViewport({
      ratio: 0.95,
    });
    expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const box = (await list.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    expect(box.y + box.height).toBeLessThanOrEqual(610);
    await queue.press("Home");
    await list.getByRole("option", { name: long + "0", exact: true }).tap();
    await expect(queue).toHaveText(long + "0");
    await expect(list).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
  });
});
