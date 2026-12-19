import { test } from "node:test";
import assert from "node:assert/strict";
import {
  active,
  calculate,
  emptySession,
  inputVersion,
  reduceSession,
  templateIds,
  verify,
} from "../src/demo.ts";

const draft = { template: "wordcount", name: "词频", queue: "default" };
const review = { type: "review", draft };
const start = { type: "start", now: 100 };
const tick = (now) => ({ type: "tick", now });

test("五个模板按输入计算，拒绝缺行、重复、计数或金额不一致", () => {
  assert.equal(templateIds.length, 5);
  for (const id of templateIds) {
    const rows = calculate(id);
    assert.ok(verify(id, rows), id);
    assert.ok(!verify(id, rows.slice(1)));
    assert.ok(!verify(id, [rows[0], ...rows]));
    rows[0].count++;
    assert.ok(!verify(id, rows));
  }
  const sales = calculate("sales");
  const revenue = (rows) => rows.reduce((sum, row) => sum + row.cents, 0);
  assert.equal(revenue(sales), 60200);
  assert.equal(revenue(calculate("daily")), revenue(sales));
  sales[0].cents++;
  assert.ok(!verify("sales", sales));
});

test("复核快照与编辑隔离，单次确认只创建一条记录", () => {
  const pending = { ...draft };
  const state = reduceSession(emptySession, { type: "review", draft: pending });
  pending.queue = "production";
  const edited = reduceSession(state, { type: "edit" });
  assert.equal(reduceSession(edited, start), edited);
  const running = reduceSession(state, start);
  assert.equal(running.runs[0].version, inputVersion);
  assert.equal(running.runs[0].queue, "default");
  assert.equal(reduceSession(running, start), running);
  assert.equal(running.runs[0].status, "Waiting");
  assert.equal(reduceSession(running, tick(1300)).runs[0].status, "Running");
  assert.equal(emptySession.runs.length, 0);
});

test("停止指定演练不会影响其他作业，终态不回滚，重试独立编号", () => {
  const run = (state) => reduceSession(reduceSession(state, review), start);
  let state = run(run(emptySession));
  state = reduceSession(state, { type: "stop", id: 1 });
  state = reduceSession(state, tick(5000));
  assert.equal(state.runs[1].status, "Cancelled");
  assert.equal(state.runs[1].results, undefined);
  assert.equal(state.runs[0].status, "Succeeded");
  assert.deepEqual(state.runs[0].results, [
    { key: "blue", count: 2 },
    { key: "green", count: 1 },
  ]);
  assert.ok(!state.runs.some(active));
  const retry = run(reduceSession(state, { type: "stop", id: 2 }));
  assert.deepEqual(
    retry.runs.map((r) => r.id),
    [3, 2, 1],
  );
  assert.deepEqual(retry.runs.slice(1), state.runs);
});
