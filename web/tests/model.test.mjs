import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptSample, sampleFailed, waiting, time } from "../src/model.ts";
import { templates, inputKinds } from "../src/templates.ts";

const snapshot = {
  source: "live",
  profile: { id: "local", name: "test", url: "http://rm.invalid" },
  clusterId: "1",
  sampledAt: "2026-01-01T00:00:00Z",
  summary: { cores: 0, cpu: 0, used: 0, memory: 4, queues: [] },
  nodes: [],
  applications: [],
};
const at = (seconds) => ({
  ...snapshot,
  sampledAt: new Date(
    Date.parse(snapshot.sampledAt) + seconds * 1000,
  ).toISOString(),
});

test("首次采集失败时不显示虚构集群、空闲读数或历史", () => {
  assert.equal(waiting.sample, null);
  assert.equal(waiting.status, "loading");
  const down = sampleFailed(waiting);
  assert.equal(down.status, "offline");
  assert.equal(sampleFailed(down).sample, null);
  const online = acceptSample(down, snapshot);
  assert.equal(online.status, "online");
  assert.equal(online.sample.history.length, 1);
  assert.equal(online.sample.history[0].cpu, null);
  assert.equal(online.sample.history[0].memory, 0);
  assert.equal(online.sample.summary, snapshot.summary);
});

test("连续三次失败才过期，恢复后保留采集中断时段", () => {
  const good = acceptSample(waiting, snapshot);
  const second = sampleFailed(sampleFailed(good));
  assert.equal(second.status, "online");
  assert.equal(second.failures, 2);
  const stale = sampleFailed(second);
  assert.equal(stale.status, "stale");
  assert.equal(sampleFailed(stale).sample, good.sample);
  const restored = acceptSample(stale, at(20));
  assert.equal(restored.failures, 0);
  assert.equal(restored.status, "online");
  assert.equal(restored.sample.history.length, 3);
  assert.equal(restored.sample.history[1].gap, true);
  assert.equal(restored.sample.history[1].memory, null);
});

test("切换集群、配置或时钟回退时清空上一次趋势", () => {
  const current = acceptSample(waiting, at(5));
  for (const change of [
    { clusterId: "2" },
    { profile: { ...snapshot.profile, id: "other" } },
    { profile: { ...snapshot.profile, url: "https://another.invalid" } },
    snapshot,
  ]) {
    const next = acceptSample(current, { ...at(10), ...change });
    assert.equal(next.sample.history.length, 1);
  }
});

test("只按上报时间保留最近三十分钟，采集间隔过长时留空", () => {
  let current = waiting;
  for (let sec = 0; sec <= 1810; sec += 5)
    current = acceptSample(current, at(sec));
  assert.equal(current.sample.history.length, 361);
  assert.equal(time(current.sample.history[0].at), "08:00:10");
  const next = acceptSample(current, at(1820));
  assert.equal(next.sample.history.at(-2).gap, true);
  assert.equal(next.sample.history.at(-1).at, at(1820).sampledAt);
});

test("五个真实作业模板只声明输入格式，不携带内置文件或计算结果", () => {
  assert.deepEqual(Object.keys(templates), [
    "wordcount",
    "keywords",
    "access",
    "sales",
    "daily",
  ]);
  assert.deepEqual(
    [...new Set(Object.values(templates).map((t) => t.input))],
    inputKinds,
  );
  for (const item of Object.values(templates))
    assert.deepEqual(Object.keys(item).sort(), [
      "engine",
      "input",
      "key",
      "label",
    ]);
});
