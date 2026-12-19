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
import { say as l, api, problem, type Binding } from "./work";
import { type InputFile } from "./LiveData";
import { templates, templateIds, type Template } from "./demo";
import { stateLabel } from "./LiveJobs";
import { t } from "./locale";
import "./experiments.css";

type Choice = { template: Template; input: string };
type Spec = {
  name: string;
  queue: string;
  critical: Template;
  limit: number;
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
type Round = {
  limit: number;
  start: number | null;
  end: number | null;
  elapsedMs: number | null;
  criticalMs: number | null;
  tasks: Task[];
};
type Experiment = {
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
  rounds: [Round, Round];
  speedup: number | null;
  reduction: number | null;
};
const label = (key: Template) => t(templates[key].label);
const duration = (ms: number | null) =>
  ms === null || ms < 0 ? "—" : (ms / 1000).toFixed(1) + l(" 秒", " s");
const stamp = (value: string | number | null) =>
  value
    ? new Date(value).toLocaleString(l("zh-CN", "en-GB"), {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      })
    : "—";
function source(template: Template, files: InputFile[]) {
  return files.filter((x) => x.kind === templates[template].input);
}
function preset(files: InputFile[]): Spec {
  const tasks = templateIds.map((template) => {
    const options = source(template, files);
    const file = options.find((x) => x.generator === "seed-v1") ?? options[0];
    return { template, input: file?.id ?? "" };
  });
  const available = tasks.filter((x) => x.input);
  const chosen = available.length >= 2 ? available.slice(-4) : tasks.slice(-4);
  return {
    name: l("电商日报 · 串并发对照", "Daily report · Scheduling"),
    queue: "default",
    tasks: chosen,
    critical: chosen[chosen.length - 1].template,
    limit: chosen.length,
  };
}
type Editor = { spec: Spec; files: InputFile[]; key: string };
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
  const set = (patch: Partial<Spec>) =>
    change({
      ...editor,
      spec: { ...spec, ...patch },
      key: crypto.randomUUID().replaceAll("-", ""),
    });
  const missing = tasks.some(
    (x) => !source(x.template, files).some((f) => f.id === x.input),
  );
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
            input:
              (options.find((x) => x.generator === "seed-v1") ?? options[0])
                ?.id ?? "",
          },
        ]
      : tasks.filter((x) => x.template !== template);
    set({
      tasks: next,
      critical: next.some((x) => x.template === critical)
        ? critical
        : next[0].template,
      limit: Math.min(limit, next.length),
    });
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && !missing) save();
      }}
    >
      <h2>{l("设计串并发实验", "Compare serial and parallel runs")}</h2>
      <p>
        {l(
          "选择 2 至 4 项，选满时可先取消一项再替换。两轮按相同顺序提交，使用同一批输入和队列。",
          "Select 2–4 jobs. At the limit, deselect one to replace it. Both rounds keep the same submission order, inputs and queue.",
        )}
      </p>
      <fieldset disabled={busy}>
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
        <div className="exp-choices">
          {templateIds.map((id) => {
            const selected = tasks.some((x) => x.template === id);
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={selected}
                  disabled={selected ? tasks.length === 2 : tasks.length === 4}
                  onChange={(e) => toggle(id, e.target.checked)}
                />
                {label(id)}
              </label>
            );
          })}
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
                <select
                  required
                  aria-label={label(template) + l("输入版本", " input version")}
                  value={present ? input : ""}
                  onChange={(e) =>
                    set({
                      tasks: tasks.map((x) =>
                        x.template === template
                          ? { template, input: e.target.value }
                          : x,
                      ),
                    })
                  }
                >
                  {!present && (
                    <option value="">
                      {l("请选择有效版本", "Select an available version")}
                    </option>
                  )}
                  {options.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name} · v{f.version} · {f.rows} {l("行", "rows")} ·{" "}
                      {f.sha.slice(0, 8)}
                    </option>
                  ))}
                </select>
                <div>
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
              "关键作业（单独比较交付时间）",
              "Critical job for delivery time",
            )}
            <select
              value={critical}
              onChange={(e) => set({ critical: e.target.value as Template })}
            >
              {tasks.map((x) => (
                <option key={x.template} value={x.template}>
                  {label(x.template)}
                </option>
              ))}
            </select>
          </label>
          <label>
            {l("第二轮并发上限", "Parallel job limit")}
            <select
              value={limit}
              onChange={(e) => set({ limit: Number(e.target.value) })}
            >
              {tasks.slice(1).map((_, i) => (
                <option key={i}>{i + 2}</option>
              ))}
            </select>
          </label>
        </div>
        {missing && (
          <p role="alert">
            {l(
              "部分输入版本不可用。请更换模板或到数据管理准备输入。",
              "Change templates or prepare compatible inputs in Data.",
            )}{" "}
            <a href="?source=live#data" className="more">
              {t("Data")} <ArrowUpRight size={14} />
            </a>
          </p>
        )}
        <small>
          {binding.actor} · {binding.target.root} · {tasks.length} × 2 ={" "}
          {tasks.length * 2}{" "}
          {l(
            "个逻辑作业，保存时不会提交。",
            "logical jobs. Saving does not submit jobs.",
          )}
        </small>
        <div className="footer">
          <button
            className="primary"
            disabled={missing || !spec.name.trim() || busy}
          >
            {busy
              ? l("核对输入中…", "Checking inputs…")
              : l("保存并核对", "Save for review")}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function Overview({ item }: { item: Experiment }) {
  const [a, b] = item.rounds;
  const gain = item.reduction;
  const metrics = [
    [
      l("串行总耗时", "Serial elapsed"),
      duration(a.elapsedMs),
      l("第一轮 · 上限 1", "Round A · Limit 1"),
    ],
    [
      l("并发总耗时", "Parallel elapsed"),
      duration(b.elapsedMs),
      l("第二轮 · 上限 ", "Round B · Limit ") + b.limit,
    ],
    [
      l("加速比", "Speedup"),
      item.speedup === null ? "—" : item.speedup.toFixed(2) + "×",
      gain === null
        ? l("需两轮成功且输出一致", "Requires matching outputs")
        : (gain >= 0
            ? l("耗时减少 ", "Time saved ")
            : l("耗时增加 ", "Time added ")) +
          (Math.abs(gain) * 100).toFixed(1) +
          "%",
    ],
    [
      l("关键作业交付", "Critical delivery"),
      duration(a.criticalMs) + " → " + duration(b.criticalMs),
      label(item.spec.critical),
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

function Timeline({ item }: { item: Experiment }) {
  const [now, setNow] = useState(Date.now);
  const running = !!item.started && !item.ended;
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  const span = Math.max(
    1000,
    ...item.rounds.flatMap((r) =>
      r.tasks.map((x) =>
        r.start && x.submitted ? (x.ended ?? now) - r.start : 0,
      ),
    ),
  );
  return (
    <div className="exp-timeline">
      <div className="exp-scale">
        <small>{l("平台时间轴", "Platform timeline")}</small>
        <div>
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <span key={f}>{((span * f) / 1000).toFixed(1)}s</span>
          ))}
        </div>
      </div>
      {item.rounds.map((r, k) => (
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
                <span className="exp-lane">
                  {start !== null && ms !== null && ms >= 0 && (
                    <i
                      style={{
                        left: (start / span) * 100 + "%",
                        width: (ms / span) * 100 + "%",
                      }}
                    />
                  )}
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
                href={"?source=live&run=" + x.runId + "#runs"}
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
      <small>
        {l(
          "两轮均从首次提交计时，含排队和输出核验。星标作业的交付时间从该轮起点计算。点选作业可查看运行详情。",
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
          "输入版本、摘要与 YARN 应用时间",
          "Inputs, checksums and YARN timestamps",
        )}
      </summary>
      {item.rounds[0].tasks.map((task, i) => (
        <div key={task.template}>
          <b>
            {label(task.template)} · {task.file} v{task.version} · {task.rows}{" "}
            {l("行", "rows")}
          </b>
          <small>SHA-256　{task.sha}</small>
          {item.rounds.map((r, k) => {
            const current = r.tasks[i];
            return (
              <div key={k}>
                {current.issue && (
                  <small>
                    {k ? "B" : "A"} · {current.issue}
                  </small>
                )}
                {current.apps.map((app) => (
                  <small key={app.id}>
                    {k ? "B" : "A"} · {app.id} · {stamp(app.started)} →{" "}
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
function Report({
  item,
  binding,
  blocked,
  busy,
  act,
  edit,
}: {
  item: Experiment;
  binding: Binding;
  blocked: boolean;
  busy: boolean;
  act: (action: "stop" | "start") => void;
  edit: (spec: Spec) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const ready = item.state === "READY";
  const sameClient = item.checked === binding.checked;
  return (
    <>
      <div className="row">
        <h2>{item.spec.name}</h2>
        <span
          className={
            "badge " +
            (item.state === "SUCCEEDED"
              ? "green"
              : item.state === "RUNNING"
                ? "blue"
                : "amber")
          }
        >
          {stateLabel(item.state)}
        </span>
      </div>
      <p>
        {stamp(item.created)}　·　{l("队列 ", "Queue ")}
        {item.spec.queue}　·　{item.mode.toUpperCase()} / {item.actor}　·　
        {item.root}　·　{l("集群 ", "Cluster ")}
        {item.cluster}
      </p>
      {ready ? (
        <div>
          <h3>{l("按以下顺序执行两轮", "Two rounds in this order")}</h3>
          {item.rounds[0].tasks.map((task, i) => (
            <div className="exp-review" key={task.template}>
              <b>
                {i + 1}　{label(task.template)}{" "}
                {task.template === item.spec.critical ? "★" : ""}
              </b>
              <span>
                {templates[task.template].engine} · {task.file} v{task.version}{" "}
                · {task.rows} {l("行", "rows")}
              </span>
            </div>
          ))}
          <p>
            {l(
              "串行上限 1，第二轮并发上限 ",
              "Serial limit 1, parallel limit ",
            )}
            {item.spec.limit} · {l("关键作业 ", "Critical job ")}
            {label(item.spec.critical)}
            <br />
            {l(
              "确认后将向真实集群提交作业，每次使用独立输出目录。Hive 可能启动多个 YARN 应用。",
              "Confirmation submits real jobs, each with a separate output. Hive may launch multiple applications.",
            )}
          </p>
          {(!sameClient || blocked) && (
            <p role="alert">
              {problem(
                Error(!sameClient ? "SOURCE_CHANGED" : "EXPERIMENT_ACTIVE"),
              )}
            </p>
          )}
        </div>
      ) : (
        <>
          <Overview item={item} />
          {item.issue && (
            <p role="alert">
              {l(
                "实验未完整通过，已停止追加提交。",
                "Comparison incomplete. No further submissions.",
              )}{" "}
              {item.issue}
            </p>
          )}
          {item.state === "STOPPING" && (
            <p>
              {l(
                "已冻结后续提交，正在核实在途作业。",
                "Submissions frozen. Checking in-flight jobs.",
              )}
            </p>
          )}
          <Timeline item={item} />
        </>
      )}
      <Evidence item={item} />
      <div className="footer">
        <button
          className="soft"
          disabled={busy}
          onClick={() => edit(item.spec)}
        >
          <Copy size={15} />
          {l("按此方案新建", "Copy plan")}
        </button>
        {ready ? (
          <button
            className="primary"
            onClick={() => act("start")}
            disabled={busy || !sameClient || blocked}
          >
            <Play size={15} />
            {l("确认启动 · ", "Start · ")}
            {item.spec.tasks.length * 2}
            {l(" 个作业", " jobs")}
          </button>
        ) : (
          !item.ended &&
          item.state !== "STOPPING" &&
          (confirm ? (
            <div className="exp-stop">
              <small>
                {l(
                  "停止剩余提交并请求取消在途作业？",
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
          ))
        )}
      </div>
    </>
  );
}
const path = "/experiments";
const query = () =>
  new URLSearchParams(location.search).get("experiment") ?? "";
export function Experiments({ binding }: { binding: Binding }) {
  const [history, setHistory] = useState<Experiment[]>();
  const [id, setId] = useState(query);
  const [editor, setEditor] = useState<Editor>();
  const [error, setError] = useState("");
  const [refreshError, setRefreshError] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const item = history?.find((x) => x.id === id);
  const active = history?.find((x) => x.started && !x.ended);
  function choose(value: string) {
    setError("");
    setEditor(undefined);
    setId(value);
    const url = new URL(location.href);
    if (value) url.searchParams.set("experiment", value);
    else url.searchParams.delete("experiment");
    window.history.replaceState(window.history.state, "", url);
  }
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
              old || rows.find((x) => x.started && !x.ended)?.id || rows[0].id,
          );
      } catch (e) {
        if (!disposed) setRefreshError(problem(e));
      } finally {
        if (!disposed)
          timer = window.setTimeout(fetchHistory, active ? 2000 : 9000);
      }
    }
    void fetchHistory();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [active?.id]);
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
  function edit(spec?: Spec) {
    void perform(async () => {
      const files = await api<InputFile[]>("/data");
      if (location.hash !== "#experiments") return;
      setEditor({
        spec: spec ?? preset(files),
        key: crypto.randomUUID().replaceAll("-", ""),
        files,
      });
    });
  }
  function act(action: "save" | "stop" | "start") {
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
      if (location.hash === "#experiments") choose(result.id);
    });
  }
  return (
    <section
      className="panel studio experiments"
      data-glass=".56"
      aria-busy={busy}
    >
      <div className="exp-toolbar">
        {history?.length && !editor ? (
          <select
            aria-label={l("实验历史", "Experiment history")}
            value={id}
            disabled={busy}
            onChange={(e) => choose(e.target.value)}
          >
            {!item && (
              <option value={id}>{l("请选择实验", "Select experiment")}</option>
            )}
            {history.map((x) => (
              <option key={x.id} value={x.id}>
                {stamp(x.created)} · {x.spec.name} · {stateLabel(x.state)}
              </option>
            ))}
          </select>
        ) : (
          <b>{t("Experiments")}</b>
        )}
        {editor ? (
          <button className="soft" disabled={busy} onClick={() => choose(id)}>
            {l("取消编辑", "Cancel")}
          </button>
        ) : (
          <button
            className="primary"
            disabled={!history || busy}
            onClick={() => edit()}
          >
            <Plus size={16} />
            {l("新建实验", "New experiment")}
          </button>
        )}
      </div>
      {refreshError && (
        <p role="alert">
          {l("状态更新失败，正在重试。", "Refresh failed. Retrying.")}{" "}
          {refreshError}
        </p>
      )}
      {active && active.id !== id && !editor && (
        <button
          className="more"
          disabled={busy}
          onClick={() => choose(active.id)}
        >
          {l("查看正在进行的实验", "View active experiment")}{" "}
          <ArrowUpRight size={15} />
        </button>
      )}
      {editor ? (
        <PlanEditor
          editor={editor}
          change={setEditor}
          save={() => act("save")}
          busy={busy}
          binding={binding}
        />
      ) : item ? (
        <Report
          key={item.id}
          item={item}
          binding={binding}
          busy={busy}
          blocked={!!active}
          act={act}
          edit={edit}
        />
      ) : history ? (
        id ? (
          <p role="alert">{problem(Error("PLAN_MISSING"))}</p>
        ) : (
          <>
            <h2>
              {l(
                "并发能让日报更早交付吗？",
                "Can parallel jobs deliver the report sooner?",
              )}
            </h2>
            <p>
              {l(
                "选取 2 至 4 个真实作业。固定输入后，比较串行和并发的整批耗时与关键作业交付时间。",
                "Choose 2–4 jobs. Compare batch and critical delivery times with identical inputs.",
              )}
            </p>
          </>
        )
      ) : (
        <p>{l("读取实验中…", "Loading experiments…")}</p>
      )}
      {busy && !editor && (
        <p role="status">{l("正在核对，请稍候…", "Checking, please wait…")}</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
