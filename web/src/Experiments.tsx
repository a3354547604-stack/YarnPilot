import { EnvironmentStatus, envReason, type Environment } from "./Environment";
import { Preflight, LiveJobs, FinishNotice, useCapacity } from "./ExperimentChecks";
import { GlassSelect } from "./GlassSelect";
import { useEffect, useState, useRef } from "react";
import {
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  CircleStop,
  Copy,
  Play,
  Plus,
  Star,
} from "lucide-react";
import {
  say as l,
  localStamp as stamp,
  api,
  missingHive,
  problem,
  type Binding,
} from "./work";
import { AddInput, formatLabel, type InputFile } from "./InputWriter";
import { ExperimentArchiveLink } from "./HBasePanel";
import { focusChoice } from "./ChoiceTrack";
import { templates, templateIds, type Template } from "./templates";
import { stateLabel } from "./LiveJobs";
import {
  Cursor,
  position,
  ResourceTrace, useSamples,
  type WindowRange,
} from "./ResourceTrace";
import {
  Limits,
  Allowance,
  PairPicker,
  LoadTable,
  delivery,
  roundId,
  planned,
} from "./ExperimentGroups";
import { t } from "./locale";
import { ExperimentAnalysis } from "./ExperimentAnalysis";
import { Optimizer, type OptimizationDrafts } from "./Optimizer";
import "./experiments.css";

type Choice = { template: Template; input: string };
export type Spec = {
  name: string;
  queue: string;
  critical: Template;
  limit: number;
  repeats: number;
  budget: number;
  deadlineSeconds: number | null;
  tasks: Choice[];
};
type Task = {
  template: Template;
  file: string;
  version: number;
  sha: string;
  rows: number;
  runId: string | null;
  state: string;
  issue: string;
  submitted: number | null;
  ended: number | null;
  apps: {
    id: string;
    state: string;
    result: string;
    started: number;
    finished: number;
  }[];
};
export type Round = {
  launchOverlap?: boolean | null;
  peakLaunchedJobs?: number | null;
  limit: number;
  start: number | null;
  end: number | null;
  elapsedMs: number | null;
  criticalMs: number | null;
  tasks: Task[];
  onTime: boolean | null;
  load: {
    at: string | null;
    running: number | null;
    pending: number | null;
    allocatedMB: number | null;
    vcores: number | null;
    activeNodes: number | null;
    reason: string;
  } | null;
};
type Median = Pick<Round, "elapsedMs" | "criticalMs">;
export type Experiment = {
  optimizing?: boolean;
  id: string;
  spec: Spec;
  created: string;
  started: string | null;
  ended: string | null;
  state: string;
  issue: string;
  mode: string;
  actor: string;
  cluster: string;
  root: string;
  checked: string;
  rounds: Round[];
  used: number;
  environment?: Environment;
  comparable?: boolean;
  loadComparison: "UNKNOWN" | "PENDING" | "MATCHED" | "VARIED";
  serialMedian: Median | null;
  parallelMedian: Median | null;
  speedup: number | null;
  reduction: number | null;
};
const label = (key: Template) => t(templates[key].label);
const duration = (ms: number | null) =>
  ms === null || ms < 0 ? "—" : (ms / 1000).toFixed(1) + l(" 秒", " s");
function source(template: Template, files: InputFile[]) {
  return files.filter((x) => (x.kind === templates[template].input || x.meta?.source === "registered") && !(x.size>2097152));
}
function preset(files: InputFile[], binding: Binding): Spec {
  const tasks = templateIds.map((template) => {
    const options = source(template, files);
    const file = options[0];
    return { template, input: file?.id ?? "" };
  });
  const available = tasks.filter(
    (x) => x.input && !missingHive(binding, x.template),
  );
  const chosen =
    available.length >= 2
      ? available.slice(-4)
      : [
          ...available,
          ...tasks.filter(
            (x) =>
              !x.input &&
              (x.template === "keywords" || x.template === "access"),
          ),
        ].slice(0, 2);
  return {
    name: l("串并发对照实验", "Serial vs parallel"),
    queue: "default",
    tasks: chosen,
    critical: chosen[chosen.length - 1].template,
    limit: chosen.length,
    repeats: 1,
    budget: chosen.length * 2,
    deadlineSeconds: null,
  };
}
export type ExperimentDraft = { spec: Spec; key: string };
type Editor = ExperimentDraft & { files: InputFile[] };
function PlanEditor({
  editor,
  change,
  save,
  busy,
  binding,
}: {
  editor: Editor;
  change: (draft: Editor) => void;
  save: () => void;
  busy: boolean;
  binding: Binding;
}) {
  const { files, spec } = editor;
  const { tasks, limit, critical } = spec;
  const [adding, add] = useState<Template>();
  const set = (patch: Partial<Spec>, versions = files) => {
    const next = { ...spec, ...patch };
    if (planned(next) !== planned(spec)) {
      next.budget =
        spec.budget === planned(spec)
          ? planned(next)
          : Math.min(next.budget, planned(next));
    }
    change({
      ...editor,
      spec: next,
      files: versions,
      key: crypto.randomUUID().replaceAll("-", ""),
    });
  };
  const missing = tasks.filter(
    (x) => !source(x.template, files).some((f) => f.id === x.input),
  );
  const lacksHive = tasks.some((x) => missingHive(binding, x.template));
  const invalidQueue = !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(spec.queue);
  const incomplete =
    tasks.length < 2 ||
    !!missing.length ||
    lacksHive ||
    invalidQueue ||
    !spec.name.trim();
  function useInput(template: Template, input: string, versions = files) {
    set(
      {
        tasks: tasks.map((x) =>
          x.template === template ? { template, input } : x,
        ),
      },
      versions,
    );
  }
  function move(i: number, offset: number) {
    const next = tasks.slice();
    next.splice(i + offset, 0, ...next.splice(i, 1));
    set({ tasks: next });
  }
  function toggle(template: Template, checked: boolean) {
    const options = source(template, files);
    const next = checked
      ? [
          ...tasks,
          {
            template,
            input: options[0]?.id ?? "",
          },
        ]
      : tasks.filter((x) => x.template !== template);
    set({
      tasks: next,
      critical: next.some((x) => x.template === critical)
        ? critical
        : next[0].template,
      limit: Math.max(2, Math.min(limit, next.length)),
    });
  }
  return (
    <>
      <form
        className="plan-editor"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && !incomplete) save();
        }}
      >
        <fieldset disabled={busy}>
          <div className="plan-layout">
            <div>
              <div className="studio-controls">
                <label>
                  {l("实验名称", "Experiment name")}
                  <input
                    value={spec.name}
                    required
                    maxLength={40}
                    onChange={(e) => set({ name: e.target.value })}
                  />
                </label>
                <label>
                  {l("YARN 队列", "YARN queue")}
                  <input
                    required
                    value={spec.queue}
                    maxLength={64}
                    pattern="[a-zA-Z0-9_][a-zA-Z0-9_.\-]{0,63}"
                    onChange={(e) => set({ queue: e.target.value })}
                  />
                </label>
              </div>
              <h3>{l("选择 2 至 4 项作业", "Choose 2–4 jobs")}</h3>
              <div className="exp-choices">
                {templateIds.map((id) => {
                  const selected = tasks.some((x) => x.template === id);
                  return (
                    <label key={id}>
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={
                          selected
                            ? tasks.length === 1
                            : tasks.length === 4 || missingHive(binding, id)
                        }
                        onChange={(e) => toggle(id, e.target.checked)}
                      />
                      {label(id)}
                      {missingHive(binding, id) &&
                        l("（缺少 Hive CLI）", " (Hive CLI unavailable)")}
                    </label>
                  );
                })}
              </div>
              <div className="choice-count" role="status">
                {l("已选 ", "Selected ")}
                {tasks.length} / 4
                {tasks.length === 4 &&
                  l(" · 先取消一项即可替换", " · Deselect a job to replace it")}
                {tasks.length === 1 &&
                  l(
                    " · 再选一项才能对比并发",
                    " · Add a job to compare concurrency",
                  )}
              </div>
              <div className="exp-inputs">
                {tasks.map(({ template, input }, i) => {
                  const options = source(template, files);
                  const present = options.some((x) => x.id === input);
                  return (
                    <div className="exp-line" key={template}>
                      <span>
                        {i + 1}　{label(template)}
                      </span>
                      {options.length ? (
                        <GlassSelect
                          required
                          aria-label={
                            label(template) + l("输入文件", " input file")
                          }
                          value={present ? input : ""}
                          onChange={(value) => useInput(template, value)}
                          placeholder={l(
                            "请选择可用文件",
                            "Select an available file",
                          )}
                          options={options.map((f) => ({
                            value: f.id,
                            label: f.name+(f.version>0?l(" · 旧版 "," · legacy ")+f.version:"")+" · "+f.rows+" "+l("行","rows"),
                          }))}
                        />
                      ) : (
                        <small className="exp-missing">
                          {input
                            ? l("原输入不可用", "Previous input unavailable")
                            : l("待添加", "Input required")}{" "}
                          · {formatLabel(templates[template].input)}
                        </small>
                      )}
                      <div>
                        <button
                          type="button"
                          className={present ? "more" : "soft"}
                          aria-haspopup="dialog"
                          aria-label={
                            l("添加输入 · ", "Add input · ") + label(template)
                          }
                          onClick={() => add(template)}
                        >
                          <Plus size={15} />
                          {l("添加输入", "Add input")}
                        </button>
                        {[-1, 1].map((d) => (
                          <button
                            type="button"
                            key={d}
                            disabled={i + d < 0 || i + d >= tasks.length}
                            aria-label={
                              (d === 1
                                ? l("下移 ", "Move down ")
                                : l("上移 ", "Move up ")) + label(template)
                            }
                            onClick={() => move(i, d)}
                          >
                            {d === 1 ? (
                              <ArrowDown size={16} />
                            ) : (
                              <ArrowUp size={16} />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="studio-controls">
                <label>
                  {l(
                    "关键作业（单独对比完成时间）",
                    "Critical job for delivery time",
                  )}
                  <GlassSelect
                    value={critical}
                    onChange={(critical) => set({ critical })}
                    options={tasks.map((x) => ({
                      value: x.template,
                      label: label(x.template),
                    }))}
                  />
                </label>
                <label>
                  {l("并发上限（作业数）", "Parallel job limit")}
                  <GlassSelect
                    value={limit}
                    disabled={tasks.length < 2}
                    onChange={(limit) => set({ limit })}
                    placeholder={l("请再选一项作业", "Select one more job")}
                    options={tasks
                      .slice(1)
                      .map((_, i) => ({ value: i + 2, label: String(i + 2) }))}
                  />
                </label>
              </div>
            </div>
            <aside className="plan-summary">
              <h3>{l("执行计划", "Execution plan")}</h3>
              <p>
                {l(
                  "每组先串行执行（A 轮），再并发执行（B 轮）。关键作业的时限从该轮首次提交起算。",
                  "Each pair runs serially (A), then in parallel (B). The critical deadline starts at the first submission of each round.",
                )}
              </p>
              {tasks.length >= 2 && <Limits spec={spec} set={set} />}
              <div className="footer">
                <small role="status">
                  {tasks.length < 2
                    ? l("还需选择 1 项作业。", "Select one more job.")
                    : lacksHive
                      ? l(
                          "当前客户端未检测到 Hive CLI，请取消每日订单汇总或更换客户端。",
                          "Deselect Daily orders or use a client with Hive CLI.",
                        )
                      : invalidQueue
                        ? problem(Error("BAD_QUEUE"))
                        : missing.length
                          ? l("待补充输入 · ", "Inputs needed · ") +
                            missing.map((x) => label(x.template)).join(" / ")
                          : !spec.name.trim()
                            ? l("请填写实验名称。", "Enter an experiment name.")
                            : binding.actor +
                              " · " +
                              binding.target.root +
                              l(
                                " · 保存时不会提交作业。",
                                " · Saving does not submit jobs.",
                              )}
                </small>
                <button className="primary" disabled={incomplete || busy}>
                  {busy
                    ? l("核对输入中…", "Checking inputs…")
                    : l("保存并核对", "Save for review")}
                </button>
              </div>
            </aside>
          </div>
        </fieldset>
      </form>
      {adding && (
        <AddInput
          template={adding}
          binding={binding}
          close={() => add(undefined)}
          written={(saved) => {
            useInput(adding, saved.id, [
              saved,
              ...files.filter((f) => f.id !== saved.id),
            ]);
            add(undefined);
          }}
        />
      )}
    </>
  );
}

export function OverlapNote({ item }: { item: Experiment }) {
  const parallel = item.rounds.filter(r => r.limit > 1 && r.end);
  if (!parallel.length || !item.environment) return null;
  const measured = parallel.filter(r => r.launchOverlap != null);
  const overlap = measured.filter(r => r.launchOverlap).length;
  if (overlap === parallel.length) return null;
  const sequential = measured.length - overlap;
  return <p className="an-note">
    {sequential > 0 && l(`有 ${sequential} 个并发轮次未观察到作业同时运行。耗时反映提交方式的差异。`,
      `No jobs overlapped in ${sequential} parallel round(s). Timings compare submission strategies. `)}
    {parallel.length > measured.length && l("部分应用缺少启动时间，无法核对这些轮次是否重叠。","Some launch times are missing. Overlap is unknown for those rounds.")}
  </p>;
}
function Overview({ item }: { item: Experiment }) {
  const multi = item.spec.repeats > 1;
  const a = multi ? item.serialMedian : item.rounds[0],
    b = multi ? item.parallelMedian : item.rounds[1];
  const gain = item.reduction;
  const metrics = [
    [
      multi
        ? l("串行中位数", "Serial median")
        : l("串行总耗时", "Serial elapsed"),
      duration(a?.elapsedMs ?? null),
      l("A 轮 · 上限 1", "Round A · Limit 1"),
    ],
    [
      multi
        ? l("并发中位数", "Parallel median")
        : l("并发总耗时", "Parallel elapsed"),
      duration(b?.elapsedMs ?? null),
      l("B 轮 · 上限 ", "Round B · Limit ") + item.spec.limit,
    ],
    [
      l("加速比", "Speedup"),
      item.speedup === null ? "—" : item.speedup.toFixed(2) + "×",
      gain === null
        ? l("需通过输出和环境检查", "Requires output and environment checks")
        : (gain >= 0
            ? l("耗时减少 ", "Time saved ")
            : l("耗时增加 ", "Time added ")) +
          (Math.abs(gain) * 100).toFixed(1) +
          "%",
    ],
    [
      multi
        ? l("关键作业完成时间中位数", "Median critical delivery")
        : l("关键作业完成时间", "Critical delivery"),
      duration(a?.criticalMs ?? null) + " → " + duration(b?.criticalMs ?? null),
      label(item.spec.critical) +
        l(" · 从每轮首次提交起算", " · From first submission"),
    ],
  ];
  return (
    <div className="exp-metrics">
      {metrics.map(([title, value, hint]) => (
        <div key={title}>
          <small>{title}</small>
          <strong>{value}</strong>
          <small>{hint}</small>
        </div>
      ))}
    </div>
  );
}

function Timeline({ item, pair, samples }: { item: Experiment; pair: number; samples: ReturnType<typeof useSamples> }) {
  const rounds = item.rounds.slice(pair * 2, pair * 2 + 2);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [cursor, move] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  const running = !!item.started && !item.ended;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const durationMs = Math.max(
    1000,
    ...rounds.flatMap((r) =>
      r.tasks.map((x) =>
        r.start && x.submitted ? (x.ended ?? now) - r.start : 0,
      ),
    ),
  );
  const [low, high] = range ?? [0, durationMs];
  const span = high - low;
  const view: WindowRange = {
    low,
    high,
    cursor,
    move,
    zoom: (r) => {
      setRange(r);
      move(null);
    },
  };
  return (
    <div className="exp-timeline">
      <div className="exp-scale">
        <small>{l("平台时间轴", "Platform timeline")}</small>
        <div>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <span key={f}>{((low + span * f) / 1000).toFixed(1)}s</span>
          ))}
        </div>
      </div>
      {rounds.map((r, k) => (
        <div className="exp-round" key={k}>
          <div className="exp-caption">
            <b>
              {k === 0
                ? l("A　串行", "A　Serial")
                : l("B　并发", "B　Parallel")}
            </b>
            <small>
              {r.start ? stamp(r.start) : l("未开始", "Not started")} ·{" "}
              {l("上限 ", "Limit ")}
              {r.limit}
            </small>
            <small className={r.onTime === false ? "exp-late" : ""}>
              {delivery(r)}
            </small>
          </div>
          {r.tasks.map((x) => {
            const start = x.submitted && r.start ? x.submitted - r.start : null;
            const ms = x.submitted ? (x.ended ?? now) - x.submitted : null;
            const content = (
              <>
                <span>
                  {label(x.template)}
                  {item.spec.critical === x.template && (
                    <Star
                      size={13}
                      fill="currentColor"
                      aria-label={l("关键作业", "Critical job")}
                    />
                  )}
                </span>
                <span
                  className="exp-lane"
                  onPointerMove={(e) => move(position(e, view))}
                >
                  {start !== null &&
                    ms !== null &&
                    ms >= 0 &&
                    start < high &&
                    start + ms > low && (
                      <i
                        style={{
                          left:
                            ((Math.max(start, low) - low) / span) * 100 + "%",
                          width:
                            ((Math.min(high, start + ms) -
                              Math.max(start, low)) /
                              span) *
                              100 +
                            "%",
                        }}
                      />
                    )}
                  <Cursor view={view} />
                </span>
                <span>
                  {x.state === "SUCCEEDED" ? duration(ms) : stateLabel(x.state)}
                  {x.runId && <ArrowUpRight size={14} />}
                </span>
              </>
            );
            return x.runId ? (
              <a
                key={x.template}
                className="exp-bar"
                href={"?run=" + x.runId + "#runs"}
                title={
                  stamp(x.submitted) +
                  " → " +
                  stamp(x.ended) +
                  " · " +
                  stateLabel(x.state)
                }
              >
                {content}
              </a>
            ) : (
              <div className="exp-bar" key={x.template}>
                {content}
              </div>
            );
          })}
        </div>
      ))}
      <ResourceTrace
        samples={samples}
        item={item}
        pair={pair}
        rounds={rounds}
        view={view}
        zoomed={!!range}
      />
      <small>
        {l(
          "每轮从第一个作业提交时开始计时。星标作业的完成时间包含等待提交、排队、执行和输出核验。点击作业查看运行详情。",
          "Both rounds start at first submission and include queuing and validation. Starred delivery is relative to the round start. Open a job for details.",
        )}
      </small>
    </div>
  );
}
function Evidence({ item }: { item: Experiment }) {
  return (
    <details className="exp-details">
      <summary>
        {l(
          "输入文件、摘要与 YARN 应用时间",
          "Inputs, checksums and YARN timestamps",
        )}
      </summary>
      {item.rounds[0].tasks.map((task, i) => (
        <div key={task.template}>
          <b>
            {label(task.template)} · {task.file} · {task.rows}{" "}
            {l("行", "rows")}
          </b>
          <small>SHA-256　{task.sha}</small>
          {item.rounds.map((r, k) => {
            const current = r.tasks[i];
            return (
              <div key={k}>
                {current.issue && (
                  <small>
                    {roundId(k)} · {current.issue}
                  </small>
                )}
                {current.apps.map((app) => (
                  <small key={app.id}>
                    {roundId(k)} · {app.id} · {stamp(app.started)} →{" "}
                    {stamp(app.finished)} · {app.state} {app.result}
                  </small>
                ))}
              </div>
            );
          })}
        </div>
      ))}
      <small>
        {l(
          "应用时间来自 YARN，按浏览器时区展示。缺失时显示横线。",
          "Application times are from YARN, in the browser time zone. Dashes indicate missing timestamps.",
        )}
      </small>
    </details>
  );
}
function ExecutionProgress({ item }: { item: Experiment }) {
  const index = item.rounds.findIndex((r) => !r.end);
  const current = item.rounds[index];
  const finished = item.rounds
    .flatMap((r) => r.tasks)
    .filter((x) => x.ended).length;

  return (
    <div>
      <div className="row" role="status">
        <b>
          {current
            ? roundId(index) +
              (index % 2
                ? l(" · 并发", " · Parallel")
                : l(" · 串行", " · Serial"))
            : l("正在核对输出", "Verifying outputs")}
        </b>
        <small>
          {l("已结束 ", "Finished ")}
          {finished} / {planned(item.spec)}
        </small>
      </div>
      <progress
        aria-label={l("实验进度", "Experiment progress")}
        value={finished}
        max={planned(item.spec)}
      />
    </div>
  );
}
function Report({
  item,
  binding,
  blocked,
  busy,
  act,
}: {
  item: Experiment;
  binding: Binding | null;
  blocked: boolean;
  busy: boolean;
  act: (action: "stop" | "start") => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const latest = Math.max(
    0,
    item.rounds.findLastIndex((r) => r.start != null),
  );
  const pair = selected ?? (item.ended ? 0 : Math.floor(latest / 2));
  const live = item.rounds.findIndex(r => r.tasks.some(t => t.runId && !t.ended));
  const livePair = Math.floor(live / 2);
  const pinned = live >= 0 && !item.ended && livePair !== pair;
  // Keep the live status attached to the current round while inspecting an older pair.
  const samples = useSamples(item, pair);
  const background = useSamples(item, livePair, pinned);
  const status = pinned ? background : samples;
  const ready = item.state === "READY";
  const late =
    item.state === "SUCCEEDED" && item.rounds.some((r) => r.onTime === false);
  const sameClient =
    !!binding &&
    item.checked === binding.checked &&
    item.cluster === binding.cluster;
  const capacity = useCapacity(ready && sameClient ? item.id : null);
  return (
    <>
      <FinishNotice item={item} samples={samples.data} />
      <div className="row choice-summary">
        <h2>{item.spec.name}</h2>
        <span
          className={
            "badge " +
            (late
              ? "amber"
              : item.state === "SUCCEEDED"
                ? "green"
                : item.state === "RUNNING"
                  ? "blue"
                  : "amber")
          }
        >
          {late
            ? l(
                "执行成功 · 部分轮次的关键作业超时",
                "Completed · Late deliveries",
              )
            : stateLabel(item.state)}
        </span>
      </div>
      <div className="experiment-context">
        <span>
          {stamp(item.created)} · {l("队列 ", "Queue ")}
          {item.spec.queue}
        </span>
        {ready && <span>{l("执行用户 ","Run as ")}{item.actor}</span>}
        <details className="work-location">
          <summary>{l("运行环境", "Run environment")}</summary>
          <code>
            {item.mode.toLowerCase() === "local"
              ? l("本地", "Local")
              : item.mode.toUpperCase()}{" "}
            · {item.actor} · {l("集群 ID", "Cluster ID")} {item.cluster}
            <br />
            {item.root}
          </code>
          {ready && <>
            {capacity && capacity.slots == null && <div>
              {item.spec.tasks.some(x => x.template === "daily")
                ? l("Hive 资源配置可能不同，未估算并发容量。", "Capacity was not estimated because Hive resources may differ.")
                : l("暂时无法估算并发容量。可在设置中重新检查作业客户端。", "Capacity estimate unavailable. Recheck the job client in Settings.")}
            </div>}
            {item.rounds[0].tasks.map(task =>
              <div key={task.template}>{task.file} · SHA-256 <code>{task.sha}</code></div>)}
            <div>
              {l("每个作业使用独立的输出目录。", "Each job uses a separate output directory.")}
              {item.spec.tasks.some(task => task.template === "daily") && l("Hive 可能启动多个 YARN 应用。", " Hive may launch multiple YARN applications.")}
            </div>
          </>}
        </details>
      </div>
      {ready ? (
        <div>
          <h3>
            {l("作业顺序", "Job order")}
          </h3>
          {item.rounds[0].tasks.map((task, i) => (
            <div className="exp-review" key={task.template}>
              <b>
                {i + 1}　{label(task.template)}{" "}
                {task.template === item.spec.critical ? "★" : ""}
              </b>
              <span>
                {templates[task.template].engine} · {task.file}{" "}
                · {task.rows.toLocaleString()} {l("行", "rows")}
              </span>
            </div>
          ))}
          <p>
            {l(`每组先串行，再并发（最多 ${item.spec.limit} 个作业）`, `Each pair runs serially, then concurrently (up to ${item.spec.limit} jobs)`)} · {l("关键作业 ", "Critical job ")}
            {label(item.spec.critical)}
          </p>
          {sameClient && <p>{l("确认后，每轮将在集群空闲时开始。等待超时会停止实验。","After confirmation, each round waits for an idle cluster. A timeout stops the experiment.")}</p>}
          {sameClient && <Preflight item={item} value={capacity} />}
          <Allowance spec={item.spec} />
          {binding && (!sameClient || blocked) && (
            <p role="alert">
              {!sameClient ? problem(Error("SOURCE_CHANGED")) :
                l("已有实验运行中，结束后可启动下一组。","Wait for the active experiment to finish.")}
            </p>
          )}
        </div>
      ) : (
        <>
          <EnvironmentStatus {...item} />
          {item.ended && <OverlapNote item={item} />}
          {item.ended ? (
            <Overview item={item} />
          ) : (
            <div className="experiment-progress">
              <ExecutionProgress item={item} />
              {sameClient &&
                item.state !== "STOPPING" &&
                (confirm ? (
                  <div className="exp-stop">
                    <small>
                      {l(
                        "停止后不再提交新作业，并请求取消已提交但未结束的作业。确定停止实验？",
                        "Cancel remaining and in-flight jobs?",
                      )}
                    </small>
                    <button className="soft" onClick={() => setConfirm(false)}>
                      {l("返回", "Back")}
                    </button>
                    <button
                      className="primary"
                      disabled={busy}
                      onClick={() => act("stop")}
                    >
                      {l("确认停止", "Confirm stop")}
                    </button>
                  </div>
                ) : (
                  <button
                    className="soft"
                    disabled={busy}
                    onClick={() => setConfirm(true)}
                  >
                    <CircleStop size={16} />
                    {l("停止实验", "Stop experiment")}
                  </button>
                ))}
            </div>
          )}
          {live >= 0 && !item.ended && <LiveJobs round={item.rounds[live]}
            history={status.error ? undefined : status.data?.find(x => x.round === live)} />}
          <Allowance spec={item.spec} item={item} />
          {item.issue && item.issue !== "BUDGET_EXHAUSTED" && (
            <p role="alert">
              {l(
                "实验未完整通过，已停止追加提交。",
                "Comparison incomplete. No further submissions.",
              )}{" "}
              {envReason(item.issue) || item.issue}
            </p>
          )}
          {item.state === "STOPPING" && (
            <p>
              {l(
                "已停止提交，正在等待 YARN 确认作业状态。",
                "Submissions frozen. Checking in-flight jobs.",
              )}
            </p>
          )}
          <PairPicker item={item} pair={pair} choose={setSelected} />
          <Timeline key={pair} item={item} pair={pair} samples={samples} />
          <LoadTable item={item} />
        </>
      )}
      {!ready && <Evidence item={item} />}
      <div className="footer">
        {binding &&
          binding.cluster === item.cluster &&
          item.ended &&
          item.rounds.some((r) => r.tasks.some((t) => t.apps.length > 0)) && (
            <ExperimentArchiveLink id={item.id} cluster={item.cluster} />
          )}
        {ready && binding && (
          <button
            className="primary"
            onClick={() => act("start")}
            disabled={busy || !sameClient || blocked}
          >
            <Play size={15} />
            {l("确认启动 · ", "Start · ")}
            {item.spec.budget}
            {l(" 个作业", " jobs")}
          </button>
        )}
      </div>
    </>
  );
}
const path = "/experiments";
const query = () =>
  new URLSearchParams(location.search).get("experiment") ?? "";
export function Experiments({
  binding,
  optimizationDrafts,
  observedCluster,
  draft,
  onDraft,
}: {
  binding: Binding | null;
  observedCluster: string | null;
  draft?: ExperimentDraft;
  optimizationDrafts: OptimizationDrafts;
  onDraft: (draft?: ExperimentDraft) => void;
}) {
  const [history, setHistory] = useState<Experiment[]>();
  const [id, setId] = useState(query);
  const [analysis, setAnalysis] = useState(
    () => new URLSearchParams(location.search).get("view") === "analysis",
  );
  const [optimizing, setOptimizing] = useState(
    () => new URLSearchParams(location.search).get("view") === "optimize",
  );
  const [files, setFiles] = useState<InputFile[]>();
  const editor = draft && files && { ...draft, files };
  const mounted = useRef(true);
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const [discardKey, setDiscardKey] = useState("");
  const [readingInputs, setReadingInputs] = useState(false);
  const revision = useRef(0);
  const item = history?.find((x) => x.id === id);
  const cluster = observedCluster ?? binding?.cluster;
  const active = history?.find((x) => x.started && !x.ended);
  const searching = history?.find((x) => x.optimizing);
  useEffect(() => {
    if (!item || query() || location.hash !== "#experiments") return;
    const url = new URL(location.href);
    url.searchParams.set("experiment", item.id);
    window.history.replaceState(window.history.state, "", url);
  }, [item?.id]);
  function choose(
    value: string,
    showAnalysis = analysis && !!history?.find((x) => x.id === value)?.ended,
    tune = false,
  ) {
    setError("");
    setDiscardKey("");
    onDraft(undefined);
    setId(value);
    setAnalysis(showAnalysis);
    setOptimizing(tune);
    const url = new URL(location.href);
    if (!tune || value !== id || !optimizing)
      url.searchParams.delete("optimization");
    if (tune) url.searchParams.set("view", "optimize");
    else if (showAnalysis) url.searchParams.set("view", "analysis");
    else url.searchParams.delete("view");
    if (value) url.searchParams.set("experiment", value);
    else url.searchParams.delete("experiment");
    window.history.replaceState(window.history.state, "", url);
  }
  useEffect(() => {
    mounted.current = true;
    if (draft) loadInputs(draft);
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let disposed = false,
      timer = 0;
    async function fetchHistory() {
      const version = revision.current;
      try {
        const rows = await api<Experiment[]>(path);
        if (disposed || version !== revision.current) return;
        setRefreshError("");
        setHistory(rows);
        if (rows.length)
          setId(
            (old) =>
              old ||
              rows.find((x) => x.optimizing || (x.started && !x.ended))?.id ||
              rows[0].id,
          );
      } catch (e) {
        if (!disposed) setRefreshError(problem(e));
      } finally {
        if (!disposed)
          timer = window.setTimeout(
            fetchHistory,
            active || searching ? 2000 : 9000,
          );
      }
    }
    void fetchHistory();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [active?.id, searching?.id]);
  async function perform(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  function loadInputs(resume?: ExperimentDraft, spec?: Spec) {
    if (!binding) return;
    void perform(async () => {
      setReadingInputs(true);
      const files = await api<InputFile[]>("/data").finally(() =>
        setReadingInputs(false),
      );
      if (!mounted.current) return;
      setFiles(files);
      if (!resume)
        onDraft({
          spec: spec ?? preset(files, binding),
          key: crypto.randomUUID().replaceAll("-", ""),
        });
    });
  }
  function act(action: "save" | "stop" | "start") {
    if (!binding) return;
    void perform(async () => {
      const result =
        action === "save" && editor
          ? await api<Experiment>(
              path + "/plans",
              "POST",
              editor.spec,
              binding,
              editor.key,
            )
          : await api<Experiment>(path + "/" + id + "/" + action, "POST");
      revision.current++;
      setHistory((rows) =>
        [result, ...(rows ?? []).filter((x) => x.id !== result.id)].sort(
          (a, b) => b.created.localeCompare(a.created),
        ),
      );
      if (mounted.current) choose(result.id, false);
    });
  }
  return (
    <section
      className="panel studio experiments"
      data-glass=".56"
      aria-busy={busy}
    >
      <div className="exp-toolbar">
        {history?.length && !draft ? (
          <GlassSelect
            aria-label={l("实验历史", "Experiment history")}
            value={id}
            disabled={busy}
            onChange={(next) => {
              const ended = !!history.find((x) => x.id === next)?.ended;
              choose(next, analysis && ended, optimizing && ended);
            }}
            placeholder={l("请选择实验", "Select experiment")}
            options={history.map((x) => ({
              value: x.id,
              label:
                x.spec.name +
                " · " +
                stateLabel(x.state) +
                " · " +
                stamp(x.created),
            }))}
          />
        ) : draft ? (
          <h2>{l("设计串并发实验", "Compare serial and parallel runs")}</h2>
        ) : (
          <b>{t("Experiments")}</b>
        )}
        {!draft && item?.ended && (
          <div
            className="analysis-switch exp-views"
            role="group"
            onKeyDown={focusChoice}
            aria-label={l("实验视图", "Experiment view")}
          >
            <button
              aria-pressed={!analysis && !optimizing}
              disabled={busy}
              onClick={() => choose(id, false)}
            >
              {l("实验回放", "Replay")}
            </button>
            <button
              aria-pressed={analysis}
              disabled={busy}
              onClick={() => choose(id, true)}
            >
              {l("性能分析", "Performance analysis")}
            </button>
            <button
              aria-pressed={optimizing}
              disabled={busy}
              onClick={() => choose(id, false, true)}
            >
              {l("自动优化", "Optimize")}
            </button>
          </div>
        )}
        {draft ? (
          <button
            className="soft"
            disabled={busy}
            aria-expanded={discardKey === draft.key}
            onClick={() =>
              setDiscardKey(discardKey === draft.key ? "" : draft.key)
            }
          >
            {l("放弃草稿", "Discard draft")}
          </button>
        ) : !binding ? null : (
          <div className="plan-actions">
            {item && (
              <button
                className="soft copy-plan"
                disabled={busy}
                onClick={() => loadInputs(undefined, item.spec)}
              >
                <Copy size={15} />
                {item.state === "READY"
                  ? l("修改并另存", "Edit as copy")
                  : l("按此方案新建", "Copy plan")}
              </button>
            )}
            <button
              className={item && !item.ended ? "soft" : "primary"}
              disabled={!history || busy}
              onClick={() => loadInputs()}
            >
              <Plus size={16} />
              {l("新建实验", "New experiment")}
            </button>
          </div>
        )}
      </div>
      {!draft && item && cluster && item.cluster !== cluster && (
        <p className="history-note">
          {l("历史集群 ID ", "Recorded cluster ID ")}
          <code>{item.cluster}</code>
          {l("，与当前集群 ID 不同。", " differs from the current cluster ID.")}
        </p>
      )}
      {draft && discardKey === draft.key && (
        <div
          className="notice"
          role="group"
          aria-label={l("放弃实验草稿", "Discard experiment draft")}
        >
          <p>
            {l(
              "放弃当前草稿会清除未保存的实验参数。已写入 HDFS 的文件会保留。",
              "Discarding clears unsaved experiment settings. Files written to HDFS are kept.",
            )}
          </p>
          <div className="file-actions">
            <button
              className="soft"
              disabled={busy}
              onClick={() => setDiscardKey("")}
            >
              {l("继续编辑", "Keep editing")}
            </button>
            <button
              className="more remove"
              disabled={busy}
              onClick={() => choose(id, analysis, optimizing)}
            >
              {l("确认放弃", "Confirm discard")}
            </button>
          </div>
        </div>
      )}
      {error && !editor && <p role="alert">{error}</p>}
      {busy && (
        <p role="status">
          {readingInputs
            ? l("正在读取 HDFS 输入文件…", "Reading HDFS input files…")
            : l("正在更新实验状态…", "Updating experiment…")}
        </p>
      )}
      {refreshError && (
        <p role="alert">
          {l("状态更新失败，正在重试。", "Refresh failed. Retrying.")}{" "}
          {refreshError}
        </p>
      )}
      {active && active.id !== id && !draft && (
        <button
          className="more"
          disabled={busy}
          onClick={() => choose(active.id)}
        >
          {l("查看正在进行的实验", "View active experiment")}{" "}
          <ArrowUpRight size={15} />
        </button>
      )}
      {searching && !draft && !optimizing && (
        <button
          className="more"
          disabled={busy}
          onClick={() => choose(searching.id, false, true)}
        >
          {l("查看运行中的优化", "View active search")}{" "}
          <ArrowUpRight size={15} />
        </button>
      )}
      {editor && binding ? (
        <PlanEditor
          editor={editor}
          change={({ spec, key, files }) => {
            setFiles(files);
            onDraft({ spec, key });
            setError("");
          }}
          save={() => act("save")}
          busy={busy}
          binding={binding}
        />
      ) : draft ? (
        !busy && (
          <button className="soft" onClick={() => loadInputs(draft)}>
            {l("重新读取输入", "Retry inputs")}
          </button>
        )
      ) : item?.ended && optimizing ? (
        <Optimizer
          key={item.id}
          drafts={optimizationDrafts}
          experiment={item}
          binding={binding}
          blocked={!!active}
          open={(other) => choose(other, false, true)}
        />
      ) : item?.ended && analysis ? (
        <ExperimentAnalysis
          key={item.id}
          item={item}
          canReadArchive={!!binding && binding.cluster === item.cluster}
          history={history ?? []}
          replay={() => choose(id, false)}
        />
      ) : item ? (
        <Report
          key={item.id}
          item={item}
          binding={binding}
          busy={busy}
          blocked={!!active || !!searching}
          act={act}
        />
      ) : history ? (
        id ? (
          <p role="alert">{problem(Error("PLAN_MISSING"))}</p>
        ) : !binding ? (
          <h2>{l("暂无实验记录", "No experiments yet")}</h2>
        ) : (
          <>
            <h2>
              {l(
                "比较串行和并发的运行时间",
                "Compare serial and parallel execution",
              )}
            </h2>
            <p>
              {l(
                "点击「新建实验」，选择 2 至 4 个作业。YarnPilot 将用同一批输入跑两轮，比较总耗时和关键作业的完成时间。输出核验通过后可继续优化并发数。",
                "Compare serial and parallel delivery for 2–4 jobs with identical inputs. After a verified run, use Optimize to search for a concurrency limit.",
              )}
            </p>
          </>
        )
      ) : (
        <p>{l("读取实验中…", "Loading experiments…")}</p>
      )}
      {error && editor && <p role="alert">{error}</p>}
    </section>
  );
}
