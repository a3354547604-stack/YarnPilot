import { test } from "node:test";
import assert from "node:assert/strict";
import {
  selectScenario,
  summarize,
  sampleFailed,
  tick,
  time,
} from "../src/model.ts";

for (const mode of ["online", "pressure", "idle"]) {
  test(mode + " 的应用、队列、节点、趋势口径一致", () => {
    const sample = selectScenario(mode).sample;
    const { queues, used, cores, running, memory, cpu } = summarize(sample);
    assert.equal(running, mode === "idle" ? 0 : 6);
    assert.equal(used, { online: 28, pressure: 32, idle: 0 }[mode]);
    assert.equal(
      used * 1024,
      sample.nodes.reduce((n, x) => n + x.memoryMiB, 0),
    );
    assert.equal(
      cores,
      sample.applications.reduce((n, x) => n + x.cores, 0),
    );
    assert.equal(sample.history.at(-1).memory, (100 * used) / memory);
    assert.equal(sample.history.at(-1).cpu, (100 * cores) / cpu);
    assert.equal(queues[0].waiting, { online: 1, pressure: 3, idle: 0 }[mode]);
    assert.ok(
      sample.applications.every(
        (a) => a.state === "RUNNING" || a.memoryMiB === 0,
      ),
    );
    assert.equal(
      sample.nodes.filter((x) => x.report === null).length,
      mode === "pressure" ? 1 : 0,
    );
  });
}
test("连续三次失败才过期，冻结末帧，恢复后重新采集", () => {
  const good = tick(selectScenario("pressure"));
  const second = sampleFailed(sampleFailed(good));
  assert.equal(second.scenario, "pressure");
  assert.equal(tick(second).failures, 0);
  const stale = sampleFailed(second);
  assert.equal(stale.scenario, "stale");
  assert.equal(tick(stale).sample, good.sample);
  assert.equal(selectScenario("stale", good).sample, good.sample);
  assert.equal(selectScenario("offline", good).sample, null);
  assert.equal(selectScenario("loading", good).sample, null);
  assert.equal(selectScenario("online", stale).failures, 0);
});
test("模拟每五秒更新耗时，每分钟滚动趋势窗口，已结束的作业耗时保持不变", () => {
  let m = selectScenario("online");
  const old = m.sample;
  for (let i = 0; i < 12; i++) m = tick(m);
  assert.equal(time(m.sample.sampledAt), "14:31:00");
  assert.equal(m.sample.history.length, 31);
  assert.equal(m.sample.history.at(-1).at, m.sample.sampledAt);
  assert.equal(
    m.sample.applications[0].elapsedMs,
    old.applications[0].elapsedMs + 60000,
  );
  assert.equal(
    m.sample.applications[3].elapsedMs,
    old.applications[3].elapsedMs,
  );
});
