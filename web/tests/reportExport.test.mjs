import { test } from "node:test";
import assert from "node:assert/strict";
import { prepare, csv } from "../src/reportExport.ts";
import { html } from "../src/reportDocument.ts";

const hidden = "DO_NOT_SHARE";
const time = (value) => ({ value, reason: "" });
const pair = (a, b) => ({ serial: time(a), parallel: time(b), savedMs: a - b });
function fixture(id = "a", parallel = 9100) {
  const start = 1700040000000;
  const item = {
    id: id.repeat(32),
    spec: {
      name: hidden,
      queue: "=" + hidden,
      critical: "daily",
      tasks: [{ template: "daily", input: hidden }],
      limit: 2,
      budget: 2,
      repeats: 1,
      deadlineSeconds: 10,
    },
    cluster: hidden,
    actor: hidden,
    root: "/" + hidden,
    mode: "ssh",
    started: new Date(start).toISOString(),
    ended: new Date(start + 30000).toISOString(),
    state: "SUCCEEDED",
    loadComparison: "MATCHED",
  };
  const duration = pair(11300, parallel),
    sha = "e".repeat(64);
  const data = {
    source: "history",
    formula: "v1",
    experiment: item.id,
    missingMetrics: [],
    validation: { comparable: true, verified: 2, planned: 2, reasons: [] },
    summary: {
      total: duration,
      critical: duration,
      speedup: 11300 / parallel,
      reduction: 1 - parallel / 11300,
    },
    evidenceRefs: [],
    perJob: [],
    state: "SUCCEEDED",
  };
  const observations = [];
  const peak = {
    memoryMB: 128,
    vcores: 0,
    memoryPoints: 1,
    corePoints: 1,
    reasons: [],
    secret: hidden,
  };
  const resources = {
    periodMs: 2000,
    points: 1,
    gaps: 0,
    truncated: false,
    cluster: peak,
    queue: peak,
  };
  item.rounds = [];
  data.rounds = [11300, parallel].map((d, i) => {
    const ref = "R" + (i + 1) + "-J1",
      submitted = start + i * 18000,
      ended = submitted + d;
    const applications = [0, 1].map(
      (a) => "application_" + hidden + "_" + i + a,
    );
    const runId = hidden + i;
    item.rounds.push({
      start: submitted,
      end: ended,
      load: { reason: "", running: 0, pending: 0 },
      tasks: [
        {
          template: "daily",
          file: hidden,
          sha,
          version: 1,
          runId,
          submitted,
          ended,
          apps: applications.map((id) => ({
            id,
            started: submitted,
            finished: ended,
            state: "FINISHED",
            result: "SUCCEEDED",
          })),
        },
      ],
    });
    data.evidenceRefs.push({
      ref,
      round: i,
      runId,
      applications,
      submittedMs: submitted,
      endedMs: ended,
      log: hidden,
    });
    observations.push({
      ref,
      state: "SUCCEEDED",
      issue: "",
      times: {
        waitBeforeSubmit: time(0),
        duration: time(d),
        delivery: time(d),
      },
      outputRows: 2,
      output: [hidden],
    });
    return {
      index: i,
      total: time(d),
      critical: time(d),
      onTime: d <= 10000,
      resources,
    };
  });
  data.perJob.push({
    template: "daily",
    sha,
    rows: 120,
    version: 1,
    critical: true,
    duration,
    waitBeforeSubmit: pair(0, 0),
    delivery: duration,
    observations,
  });
  return { item, data };
}
test("三种格式只包含白名单字段，真实应用和自由文本不外泄", () => {
  const x = fixture();
  x.data.missingMetrics = ["<script>" + hidden + "</script>"];
  x.item.rounds[0].load.reason = "=CLEARTEXT(" + hidden + ")";
  x.data.evidenceRefs[0].log = "<img src='//invalid'>";
  const bundle = prepare(x);
  for (const file of [
    csv(bundle),
    html(bundle, "zh"),
    html(bundle, "en"),
    JSON.stringify(bundle),
  ]) {
    assert.doesNotMatch(
      file,
      /DO_NOT_SHARE|application_|<script|<img|CLEARTEXT/,
    );
    assert(!file.includes(x.item.id));
    assert.match(file, /R2-J1-A2/);
  }
  assert.match(html(bundle, "en"), /Serial and parallel performance/);
  assert.match(html(bundle, "zh"), /缩短 2.200 s/);
  assert.equal(bundle.current.rounds[0].load.reason, "UNKNOWN");
  assert.equal(bundle.current.rounds[0].load.running, 0);
});
test("新方案无需指定单项作业即可导出和对照历史整批用时", () => {
  const x = fixture();
  delete x.item.spec.critical;
  delete x.item.spec.deadlineSeconds;
  x.data.perJob[0].critical = false;
  const bundle = prepare(x, fixture("b"));
  assert.equal(bundle.current.conditions.critical, null);
  assert.equal(bundle.comparison.comparable, true);
  assert.doesNotMatch(html(bundle, "zh"), /关键作业|星标|时限/);
  assert.match(html(bundle, "zh"), /各作业用时/);
});
test("同输入同任务复跑按对照减当前计算，忽略旧版单项时限", () => {
  const current = fixture(),
    prior = fixture("b", 8800);
  prior.item.spec.deadlineSeconds = 15;
  const b = prepare(current, prior);
  assert.deepEqual(b.comparison.changes, []);
  assert.equal(b.comparison.serialSavedMs, 0);
  assert.equal(b.comparison.parallelSavedMs, -300);
  assert.doesNotMatch(html(b, "zh"), /时限|关键作业|按时次数/);
  assert.equal(b.current.jobs[0].observations[0].apps.length, 2);
});
test("跨输入、队列、集群或环境不比较，不将对照连接写入报告", () => {
  for (const key of ["input", "queue", "cluster", "actor", "budget"]) {
    const old = fixture("b");
    if (key === "input") old.item.spec.tasks[0].input = "changed";
    else if (key === "queue") old.item.spec.queue = "private-queue";
    else if (key === "budget") old.item.spec.budget = 1;
    else old.item[key] = "different";
    const b = prepare(fixture(), old);
    assert(!b.comparison.comparable);
    assert.equal(b.comparison.parallelSavedMs, null);
    assert(!JSON.stringify(b).includes("private-queue"));
    assert.match(html(b, "zh"), /不计算跨实验差值/);
  }
});
test("失败或取消时保留观测，隐去收益，缺失采样保留原因", () => {
  const x = fixture();
  x.item.state = x.data.state = "CANCELLED";
  x.data.validation = {
    comparable: false,
    verified: 1,
    planned: 2,
    reasons: ["CANCELLED"],
  };
  x.data.rounds[1].resources.queue = {
    memoryMB: null,
    vcores: null,
    memoryPoints: 0,
    corePoints: 0,
    reasons: ["NO_SAMPLES"],
  };
  const b = prepare(x);
  assert.equal(b.current.summary.speedup, null);
  assert.equal(b.current.jobs[0].duration.savedMs, null);
  assert.equal(b.current.jobs[0].observations[1].durationMs, 9100);
  const page = html(b, "zh");
  assert.match(page, /证据不足/);
  assert.match(page, /NO_SAMPLES/);
  assert.doesNotMatch(page, /缩短 2.200|NaN|undefined/);
});
test("CSV 对照实验分行，保留毫秒、零值、应用顺序与单位", () => {
  const x = prepare(fixture(), fixture("b"));
  const text = csv(x);
  assert.equal(text.charCodeAt(0), 0xfeff);
  const [head, ...rows] = text
    .trim()
    .split("\r\n")
    .map((line) => line.slice(1, -1).split('","'));
  assert.equal(rows.length, 4);
  assert(rows.every((row) => row.length === head.length));
  assert.equal(rows[1][head.indexOf("app_aliases")], "R2-J1-A1|R2-J1-A2");
  assert.equal(rows[1][head.indexOf("duration_ms")], "9100");
  assert.equal(rows[1][head.indexOf("cluster_vcores")], "0");
  assert.equal(rows[2][head.indexOf("role")], "reference");
  assert.equal(x.units.memory, "MB");
});
test("拒绝未结束、模拟、错位和陈旧快照", () => {
  for (const update of [
    (x) => (x.item.ended = null),
    (x) => (x.data.source = "mock"),
    (x) => (x.data.experiment = "foreign"),
    (x) => x.data.evidenceRefs[0].applications.reverse(),
    (x) => x.data.evidenceRefs[0].submittedMs++,
    (x) => (x.data.perJob[0].sha = "different"),
    (x) => x.data.evidenceRefs.pop(),
    (x) => (x.data.formula = "next"),
  ]) {
    const x = fixture();
    update(x);
    assert.throws(() => prepare(x));
  }
});
test("离线 HTML 禁止外部资源并提供打印样式", () => {
  const page = html(prepare(fixture()), "zh");
  assert.match(page, /http-equiv="Content-Security-Policy"/);
  assert.match(page, /default-src &#39;none&#39;/);
  assert.match(page, /@media print/);
  assert.doesNotMatch(page, /https?:|<script|<iframe|<form|<link|<object/);
});

test("条件变化或历史缺失环境证据不导出加速比", () => {
  for (const load of ["VARIED","UNKNOWN"]) {
    const x = fixture();
    x.item.loadComparison = load;
    const bundle = prepare(x);
    assert.equal(bundle.current.validation.comparable,false);
    assert.equal(bundle.current.summary.speedup,null);
    assert.doesNotMatch(html(bundle,"zh"), /缩短 2.200 s/);
    assert.match(csv(bundle), /false/);
  }
});
