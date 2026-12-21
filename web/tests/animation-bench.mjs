// Run from web with "node tests/animation-bench.mjs [baseline.html] [dist/index.html]".
// A fixed amount of work per run. Measure browser frames separately from DOM acknowledgement.
import { chromium } from "playwright";
import { resolve } from "node:path";
import { entry, serveMonitor } from "./monitor-fixture.ts";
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
const cpuRate = Number(process.env.CPU_RATE || 1);
assert.ok(
  Number.isFinite(cpuRate) && cpuRate >= 1,
  "CPU_RATE must be at least 1",
);
console.log("CPU slowdown", cpuRate);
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
      if (cpuRate > 1)
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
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
      // Tide uses a shared offscreen canvas. Count draws on the active engine
      // without accidentally creating a second context on the Alpine canvas.
      await page.addInitScript(() => {
        const gl = WebGL2RenderingContext.prototype;
        // Use the native clock for the driver so it is not included in the
        // cumulative callback time of the application under test.
        window.nextFrame = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) =>
          window.nextFrame((now) => {
            const start = performance.now();
            try {
              cb.call(window, now);
            } finally {
              window.rafMs += performance.now() - start;
            }
          });
        window.resetWork = () => {
          window.rafMs = window.draws = window.pixels = 0;
        };
        window.resetWork();
        // Count pixels actually copied out of WebGL into visible 2D canvases.
        // This is transfer volume, not a timer or an estimate of GPU time.
        const sources = new WeakSet();
        const ctx = CanvasRenderingContext2D.prototype;
        const copy = ctx.drawImage;
        ctx.drawImage = function (source, ...args) {
          if (sources.has(source)) {
            window.pixels +=
              args.length >= 4
                ? args[2] * args[3]
                : source.width * source.height;
          }
          return copy.call(this, source, ...args);
        };
        const draw = gl.drawArrays;
        gl.drawArrays = function (...args) {
          sources.add(this.canvas);
          window.draws++;
          if (!window.glRenderer) {
            const ext = this.getExtension("WEBGL_debug_renderer_info");
            window.glRenderer = ext
              ? this.getParameter(ext.UNMASKED_RENDERER_WEBGL)
              : "unknown";
          }
          return draw.apply(this, args);
        };
      });
      await serveMonitor(page, resolve(paths[i]));
      await page.goto(entry);
      await page.waitForSelector(".metricValue");
      await page.waitForSelector("html.gpu nav button", { timeout: 6000 });
      await page.waitForTimeout(1150);
      const renderer = await page.evaluate(() => window.glRenderer);
      assert.ok(renderer, "No WebGL2 draws were recorded");
      if (!round) console.log(browser.version(), renderer);
      const result = {};
      for (const mode of [
        "hover",
        "drag",
        "scroll",
        "popover",
        "theme",
        "tabs",
      ]) {
        // Separate the previous gesture's residual glow from the scroll.
        if (mode === "scroll") await page.waitForTimeout(800);
        if (mode === "drag") {
          const box = await page.locator("nav button").first().boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + 10);
        }
        await page.evaluate(() => window.resetWork());
        const before = await metrics();
        if (mode === "drag") await page.mouse.down();
        const data = await page.evaluate(async (mode) => {
          const raf = () => new Promise((resolve) => window.nextFrame(resolve));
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
                  } else window.nextFrame(check);
                };
                window.nextFrame(check);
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
            if (
              mode === "drag" &&
              !nav.classList.contains("dragging") &&
              !nav.hasAttribute("data-glass-moving")
            )
              throw Error("Drag did not start");
          }
          samples.sort((a, b) => a - b);
          changes.sort((a, b) => a - b);
          contentFrames.sort((a, b) => a - b);
          return {
            frames: samples.length,
            fps: (1000 * samples.length) / samples.reduce((a, b) => a + b),
            p95: samples[Math.ceil(samples.length * 0.95) - 1],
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
        // Charge the release spring and the final scroll refresh to the
        // gesture. FPS above covers the active motion only.
        await page.waitForTimeout(450);
        const settled = await page.evaluate(() => ({
          totalDraws: window.draws,
          mpx: window.pixels / 1e6,
          rafMs: window.rafMs,
        }));
        const tail = await metrics();
        Object.assign(result[mode], settled, {
          totalCpu: (tail.TaskDuration - before.TaskDuration) * 1000,
          script: (tail.ScriptDuration - before.ScriptDuration) * 1000,
        });
      }
      if (await page.locator("nav[data-travel]").count()) {
        Object.assign(result.drag, await trackLens(page));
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

async function trackLens(page) {
  // Read just the middle scanline, in a separate pass. Reading Canvas 2D
  // forces synchronization, so these samples must not feed the frame timers.
  const button = page.locator("nav button").first();
  const b = await button.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  try {
    await page.waitForSelector("nav[data-glass-moving] > canvas");
    return await page.evaluate(async () => {
      const nav = document.querySelector("nav");
      const lens = nav.querySelector(":scope > canvas");
      const ctx = lens.getContext("2d");
      const positions = [...nav.querySelectorAll("button")].map((el) =>
        el.getBoundingClientRect(),
      );
      const a = positions[0],
        b = positions.at(-1);
      const start = a.x + a.width / 2,
        end = b.x + b.width / 2;
      const y = a.y + a.height / 2;
      const frame = () => new Promise((resolve) => window.nextFrame(resolve));
      await frame();
      const distances = [];
      for (let i = 1; i <= 60; i++) {
        const x =
          start + ((end - start) * (1 - Math.cos((i * Math.PI) / 30))) / 2;
        nav.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: x,
            clientY: y,
            pointerId: 1,
            pointerType: "mouse",
            isPrimary: true,
          }),
        );
        await frame();
        const box = lens.getBoundingClientRect();
        const row = Math.floor(((y - box.top) * lens.height) / box.height);
        const rgba = ctx.getImageData(0, row, lens.width, 1).data;
        // The body is opaque. Ignore shadows and anti-aliased edge pixels.
        let l = -1,
          r = 0;
        for (let k = 0; k < lens.width; k++) {
          if (rgba[4 * k + 3] < 128) continue;
          if (l === -1) l = k;
          r = k + 1;
        }
        if (l === -1 || r - l < 10) throw Error("Empty lens");
        const center = box.x + ((l + r) * box.width) / (2 * lens.width);
        distances.push(Math.abs(x - center));
      }
      distances.sort((a, b) => a - b);
      return {
        trackingP95: distances[Math.ceil(0.95 * distances.length) - 1],
        trackingMax: distances.at(-1),
      };
    });
  } finally {
    await page.mouse.up();
  }
}
