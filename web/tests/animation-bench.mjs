// Run from web with "node tests/animation-bench.mjs [baseline.html] [dist/index.html]".
// A fixed amount of work per run. Measure browser frames separately from DOM acknowledgement.
import { chromium } from "playwright";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { strict as assert } from "node:assert";

const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "chrome",
});
const paths = process.argv.slice(2);
if (!paths.length) paths.push("dist/index.html");
const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return (
    (sorted[Math.floor((xs.length - 1) / 2)] +
      sorted[Math.floor(xs.length / 2)]) /
    2
  );
};
const rounds = Number(process.env.ROUNDS || 3);
assert.ok(
  Number.isInteger(rounds) && rounds > 0,
  "ROUNDS must be a positive integer",
);
const trials = paths.map(() => []);
try {
  for (let round = 0; round < rounds; round++) {
    const order = [...paths.keys()];
    if (round % 2) order.reverse();
    for (const i of order) {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        reducedMotion: "no-preference",
      });
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Performance.enable");
      const metrics = async () =>
        Object.fromEntries(
          (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
            m.name,
            m.value,
          ]),
        );
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(pathToFileURL(resolve(paths[i])).href);
      await page.waitForSelector("html.gpu nav button", { timeout: 6000 });
      const renderer = await page.evaluate(() => {
        const gl = document.querySelector("#scene").getContext("webgl2");
        window.draws = 0;
        const draw = gl.drawArrays;
        gl.drawArrays = function (...args) {
          window.draws++;
          return draw.apply(this, args);
        };
        const ext = gl.getExtension("WEBGL_debug_renderer_info");
        return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
      });
      if (!round) console.log(browser.version(), renderer);
      await page.waitForTimeout(1150);
      const result = {};
      for (const mode of [
        "hover",
        "drag",
        "scroll",
        "popover",
        "theme",
        "tabs",
      ]) {
        if (mode === "drag") {
          const box = await page.locator("nav button").first().boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + 10);
          await page.mouse.down();
        }
        const before = await metrics();
        const data = await page.evaluate(async (mode) => {
          const raf = () =>
            new Promise((resolve) => requestAnimationFrame(resolve));
          const nav = document.querySelector("nav"),
            buttons = nav.querySelectorAll("button");
          const { x, y, width, height } = nav.getBoundingClientRect();
          const samples = [],
            changes = [],
            contentFrames = [];
          let prev = await raf();
          const next = async () => {
            const time = await raf();
            samples.push(time - prev);
            prev = time;
          };
          const sample = async (duration) => {
            const start = prev;
            do {
              await next();
            } while (prev - start < duration);
          };
          window.draws = 0;
          if (mode === "tabs") {
            for (const idx of [4, 2, 3, 1, 4, 0]) {
              const target = buttons[idx];
              const previous = document.querySelector(".view-content");
              const start = performance.now();
              await new Promise((resolve, reject) => {
                const timeout = setTimeout(
                  () => reject(new Error("Missing page change")),
                  2500,
                );
                const watch = new MutationObserver(() => {
                  if (target.getAttribute("aria-current") === "page") {
                    watch.disconnect();
                    clearTimeout(timeout);
                    resolve();
                  }
                });
                watch.observe(nav, {
                  subtree: true,
                  attributeFilter: ["aria-current"],
                });
                target.click();
              });
              changes.push(performance.now() - start);
              // Observe the first rendering opportunity with the *new* panel
              // present. A posted task runs after that frame's rendering steps.
              // This includes style and layout, not physical display latency.
              const contentFrame = new Promise((resolve, reject) => {
                const check = () => {
                  const panel = document.querySelector(".view-content");
                  if (panel && panel !== previous && panel.childElementCount) {
                    setTimeout(() => resolve(performance.now() - start), 0);
                  } else if (performance.now() - start > 2000) {
                    reject(Error("New view not mounted"));
                  } else requestAnimationFrame(check);
                };
                requestAnimationFrame(check);
              });
              await sample(480);
              contentFrames.push(await contentFrame);
            }
          } else if (mode === "theme" || mode === "popover") {
            const button = document.querySelector(
              mode === "theme" ? ".appearance button" : "#tune",
            );
            button.click();
            await sample(585);
            button.click();
            await sample(470);
          } else {
            const max = Math.min(
              200,
              document.documentElement.scrollHeight - innerHeight,
            );
            if (mode === "scroll" && max < 20) throw Error("No scroll range");
            for (let i = 0; i < 60; i++) {
              const u = (1 - Math.cos((i * Math.PI) / 30)) / 2;
              if (mode === "scroll") scrollTo(0, u * max);
              else
                nav.dispatchEvent(
                  new PointerEvent("pointermove", {
                    bubbles: true,
                    clientX: x + 50 + (width - 100) * u,
                    clientY: y + height / 2,
                    pointerId: 1,
                    pointerType: "mouse",
                    isPrimary: true,
                  }),
                );
              await next();
            }
            if (mode === "drag" && !nav.classList.contains("dragging"))
              throw Error("Drag did not start");
          }
          samples.sort((a, b) => a - b);
          changes.sort((a, b) => a - b);
          contentFrames.sort((a, b) => a - b);
          return {
            frames: samples.length,
            fps: (1000 * samples.length) / samples.reduce((a, b) => a + b),
            p95: samples[Math.floor(samples.length * 0.95)],
            slow: samples.filter((x) => x > 24).length,
            draws: window.draws,
            ack: changes.length ? (changes[2] + changes[3]) / 2 : undefined,
            content: contentFrames.length
              ? (contentFrames[2] + contentFrames[3]) / 2
              : undefined,
          };
        }, mode);
        const after = await metrics();
        result[mode] = {
          ...data,
          layout: after.LayoutCount - before.LayoutCount,
          cpu: (after.TaskDuration - before.TaskDuration) * 1000,
        };
        if (mode === "drag") {
          await page.mouse.up();
          await page.mouse.move(1, 1);
        }
        await page.waitForTimeout(300);
      }
      assert.deepEqual(errors, []);
      trials[i].push(result);
      console.log(
        "trial",
        round + 1,
        paths[i],
        JSON.stringify(result, (_, x) =>
          typeof x === "number" ? +x.toFixed(2) : x,
        ),
      );
      await page.close();
    }
  }
  for (const [i, items] of trials.entries()) {
    const summary = {};
    for (const [mode, stats] of Object.entries(items[0])) {
      summary[mode] = Object.fromEntries(
        Object.keys(stats)
          .filter((k) => stats[k] !== undefined)
          .map((k) => [k, +median(items.map((r) => r[mode][k])).toFixed(2)]),
      );
    }
    console.log(paths[i], "medians");
    console.table(summary);
  }
} finally {
  await browser.close();
}
