import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readings,
  segments,
  nearest,
  stats,
  staleSample,
} from "../src/resourceHistory.ts";

const round = {
  start: 1000,
  tasks: [{ template: "daily", runId: "r", apps: [{ id: "application_x" }] }],
};
const app = (id, memoryMB, reason = "") => ({
  id,
  memoryMB,
  reason,
  started: 990,
  finished: null,
});
function point(at, mb, apps = []) {
  return {
    at,
    received: at + 50,
    cluster: { memoryMB: mb, reason: mb === null ? "PARTIAL" : "" },
    queue: { vcores: 2, reason: "" },
    runs: [{ runId: "r", reason: "", apps }],
    reason: "",
  };
}
const history = {
  periodMs: 2000,
  source: "history",
  points: [
    point(1000, 0),
    point(3000, 256),
    point(11000, 512),
    point(13000, null),
    point(15000, 768),
  ],
};
test("实验采样不跨停服空档或缺失点连线，保留实际零值", () => {
  const rows = readings(history, round, "cluster", "memoryMB");
  assert.deepEqual(
    segments(rows).map((r) => r.length),
    [2, 1, 1],
  );
  assert.deepEqual(stats(rows), { valid: 4, peak: 768, first: 0, last: 14000 });
  assert.equal(nearest(rows, 6000, 2000), undefined);
  assert.equal(nearest(rows, 200, 2000).value, 0);
  assert.equal(nearest(rows, 11900, 2000).reason, "PARTIAL");
  assert.equal(stats(rows.slice(0, 2)).peak, 256);
  assert.equal(readings(history, round, "queue", "vcores")[0].value, 2);
});
test("任务按在途应用合计，应用单选和时钟异常可核对", () => {
  const h = {
    ...history,
    points: [
      point(1000, 100, [app("application_x", 10), app("y", 20)]),
      point(3000, 110, [app("application_x", 10, "TERMINAL"), app("y", 30)]),
      point(5000, 120, [app("y", null, "PARTIAL")]),
      point(4900, 120, [{ ...app("y", 5), started: 5150 }]),
    ],
  };
  const task = readings(h, round, "daily", "memoryMB");
  assert.deepEqual(
    task.map((r) => r.value),
    [30, 30, null, 5],
  );
  assert.equal(task[3].clock, true);
  assert.equal(task[3].gap, true);
  assert.deepEqual(
    readings(h, round, "application_x", "memoryMB").map((r) => r.value),
    [10, null, null, null],
  );
  assert.equal(
    stats(readings(h, round, "application_missing", "memoryMB")).peak,
    null,
  );
});
test("连续三个采集周期中断时提示过期，恢复后清除，历史不会变过期", () => {
  const h = { ...history, source: "live", now: 21050 };
  assert(staleSample(h, 1000));
  assert(!staleSample({ ...h, source: "history" }, 1000));
  assert(!staleSample({ ...h, now: 21049 }, 1000));
  const failed = [17000, 19000, 21000].map((t) => ({
    ...point(t, null),
    reason: "DENIED",
  }));
  assert(staleSample({ ...h, points: failed }, 1000));
  assert(!staleSample({ ...h, points: [...failed, point(21000, 0)] }, 1000));
});
