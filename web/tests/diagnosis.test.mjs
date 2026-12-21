import assert from "node:assert/strict";
import { test } from "node:test";
import { diagnose, advice } from "../src/diagnosis.ts";

const failed = { state: "FAILED", issue: "CLIENT_FAILED", apps: [], log: "" };

test("平台校验结论优先于日志，客户端明确错误码优先于一般文字", () => {
  const log = "YP_ERROR INPUT_MISSING\r\nPermission denied";
  assert.equal(diagnose({ ...failed, issue: "COUNTER_MISMATCH", log }).cause, "counter");
  const d = diagnose({ ...failed, log });
  assert.equal(d.cause, "input");
  assert.deepEqual(d.evidence[1], { source: "log", marker: "INPUT_MISSING", line: 1 });
});

test("诊断证据不复制原始日志、路径、凭据或未知错误码", () => {
  const log = "bearer private-1\nAccessControlException: /private-2\n<script>private-3</script>";
  const d = diagnose({ ...failed, log, issue: "private-4" });
  assert.equal(d.cause, "permission");
  assert.equal(d.evidence[1].line, 2);
  assert.doesNotMatch(JSON.stringify(d), /private|script/);
});

test("作业生命周期优先，回执不明时不按日志猜测失败", () => {
  const log = "OutOfMemoryError";
  for (const state of ["SUCCEEDED", "CANCELLED", "RUNNING", "QUEUED", "STOPPING", "SUBMITTING"])
    assert.equal(diagnose({ ...failed, log, state }), null);
  assert.equal(diagnose({ ...failed, log, state: "UNKNOWN", issue: "NO_RECEIPT" }).cause, "receipt");
  assert.equal(diagnose({ ...failed, log, state: "UNKNOWN", issue: "MISSING_APP" }).cause, "missingApp");
});

test("多应用以实际失效或等待的阶段作证，等待不直接判内存不足", () => {
  const apps = [{ state: "FINISHED", result: "SUCCEEDED" }, { state: "ACCEPTED" }];
  const d = diagnose({ ...failed, apps, state: "WAITING" });
  assert.equal(d.cause, "waiting");
  assert.equal(d.evidence[0].app, 2);
  apps[1].state = "FAILED";
  assert.equal(diagnose({ ...failed, apps }).evidence[1].app, 2);
  assert.equal(diagnose({ ...failed, state: "WAITING" }), null);
});

test("规则覆盖常见客户端故障并保留未知状态", () => {
  for (const [log, cause] of [
    ["Input path does not exist: /path", "input"],
    ["FileAlreadyExistsException: Output directory already exists", "exists"],
    ["YP_ERROR INPUT_CHANGED", "changed"],
    ["YP_ERROR OUTPUT_EXISTS", "exists"],
    ["bash: hive: command not found", "hive"],
    ["submitted to unknown queue", "queue"],
    ["java.lang.OutOfMemoryError: Java heap space", "memory"],
    ["FileNotFoundException: job.jar", "submission"],
  ]) assert.equal(diagnose({ ...failed, log }).cause, cause);
  assert.equal(diagnose({ ...failed, issue: "" }).cause, "unknown");
  assert.equal(diagnose({ ...failed, issue: "constructor" }).cause, "unknown");
  assert.equal(diagnose({ ...failed, issue: "CLIENT_START_FAILED" }).cause, "connection");
  for (const messages of Object.values(advice)) assert.ok(messages.every((message) => message.trim()));
});
