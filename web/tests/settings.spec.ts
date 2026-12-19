import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { mkdtemp, rm as removeTestDir } from "node:fs/promises";
import { tmpdir } from "node:os";

const java = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", "java")
  : "java";
const jar = resolve("../server/target/yarnpilot.jar");
let service: ChildProcess | undefined;

async function start(folder: string) {
  const proc = (service = spawn(
    java,
    ["-jar", jar, "--server.port=0", "--yarnpilot.data-dir=" + folder],
    { windowsHide: true },
  ));
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Startup timed out")), 20000);
    let log = "";
    proc.stdout.on("data", (chunk) => {
      log += chunk.toString();
      const port = log.match(/Tomcat started on port (\d+)/)?.[1];
      if (port) {
        clearTimeout(timer);
        resolve("http://127.0.0.1:" + port);
      }
    });
    proc.stderr.on("data", (chunk) => {
      log += chunk.toString();
    });
    proc.once("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.once("exit", () => {
      clearTimeout(timer);
      reject(Error(log.slice(-1200)));
    });
  });
}
async function stop() {
  if (service?.pid && service.exitCode === null) {
    const done = once(service, "exit");
    service.kill();
    await done;
  }
  service = undefined;
}

test("独立数据库和本机只读端点，重启重新探测、保存与清除", async ({
  page,
}, info) => {
  test.setTimeout(75000);
  const data = await mkdtemp(join(tmpdir(), "yarnpilot-test-"));
  let denied = false,
    calls = 0;
  const rm = createServer((req, res) => {
    if (req.url !== "/ws/v1/cluster/info" || req.method !== "GET") {
      res.writeHead(404).end();
      return;
    }
    calls++;
    res.writeHead(denied ? 403 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ clusterInfo: { id: 1700000001000 } }));
  });
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const name = page.locator('input[name="name"]'),
    url = page.locator('input[name="url"]');
  const result = page.locator(".connection .result");
  try {
    rm.listen(0, "127.0.0.1");
    await once(rm, "listening");
    const addr = rm.address();
    if (typeof addr !== "object" || !addr)
      throw Error("Test listener unavailable");
    const root = "http://127.0.0.1:" + addr.port;
    const base = await start(data);
    await page.goto(base + "/#settings");
    await expect(name).toBeEnabled();
    await expect(page.locator(".cluster")).toContainText("模拟数据");
    await name.fill("课程实验");
    await url.fill(root + "/invalid");
    await button("保存并检查").click();
    await expect(url).toHaveAttribute("aria-invalid", "true");
    await expect(result).toContainText("根地址");
    expect(calls).toBe(0);
    await url.fill(root + "/");
    await button("测试连接").click();
    await expect(result).toContainText("集群信息可读");
    expect(
      (await (await page.request.get(base + "/api/v1/settings")).json())
        .connection,
    ).toBeNull();
    await button("保存并检查").click();
    await expect(result).toContainText("1700000001000");
    await expect(page.locator(".connection .badge")).toHaveText("已保存");
    await expect(url).toHaveValue(root);
    await page.screenshot({ path: info.outputPath("settings.png") });
    await button("切换主题").click();
    await button("English").click();
    await expect(page.getByText("Saved locally · SQLite")).toBeVisible();
    await stop();
    denied = true;
    await page.goto((await start(data)) + "/#settings");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body")).toHaveClass(/night/);
    await expect(name).toHaveValue("课程实验");
    await expect(url).toHaveValue(root);
    await expect(result).toContainText("HTTP 403");
    await expect(result).not.toContainText("1700000001000");
    expect(calls).toBe(3);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: info.outputPath("denied.png") });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(page.getByText("Saved locally · SQLite")).toBeInViewport();
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      expect(
        await page.evaluate(() => document.body.scrollWidth <= innerWidth),
      ).toBeTruthy();
    }
    await button("Clear connection").click();
    await button("Cancel").click();
    await expect(name).toHaveValue("课程实验");
    await button("Clear connection").click();
    await button("Remove").click();
    await expect(name).toHaveValue("");
    await page.reload();
    await expect(page.locator(".connection .badge")).toHaveText(
      "Not configured",
    );
    await page.route(
      "**/api/v1/settings/preferences",
      (route) =>
        route.fulfill({ status: 503, json: { code: "STORAGE_UNAVAILABLE" } }),
      { times: 1 },
    );
    await button("Theme").click();
    await expect(page.getByRole("alert")).toContainText(
      "Preferences not saved.",
    );
    await button("Retry").click();
    await expect(page.getByText("Saved locally · SQLite")).toBeVisible();
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body")).not.toHaveClass(/night/);
    await page.route("**/api/v1/settings", (route) => route.abort(), {
      times: 1,
    });
    await page.reload();
    await expect(page.getByRole("alert")).toContainText("无法读取配置");
    await button("重试").click();
    await expect(name).toBeEnabled();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    expect(errors).toEqual([]);
  } finally {
    await stop();
    rm.close();
    await removeTestDir(data, { recursive: true, force: true });
  }
});
