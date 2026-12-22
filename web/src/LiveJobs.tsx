import { GlassSelect } from "./GlassSelect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Activity,
  ChevronRight,
  Download,
  FileCheck2,
  Play,
  RotateCcw,
  RefreshCw,
  Square,
  TerminalSquare,
  CircleAlert,
  Plus,
} from "lucide-react";
import { templates, templateIds, type Template } from "./templates";
import {
  AddInput,
  countLabel,
  formatHint,
  formatLabel,
  type InputFile,
} from "./InputWriter";
import {
  useVisibleChoice,
  api,
  problem,
  say as l,
  type Binding,
  missingHive,
} from "./work";
import { t } from "./locale";
import { advice, diagnose } from "./diagnosis";
type Draft = { name: string; template: Template; input: string; queue: string };
type Plan = {
  draft: Draft;
  id: string;
  data: InputFile;
  output: string;
  binding: Binding;
  expected: { invalid: number; units: number; cents: number; lines: string[] };
};
type Application = {
  id: string;
  state: string;
  result: string;
  started: number;
  finished: number;
  progress: number;
};
type Origin = {
  kind: "EXPERIMENT" | "OPTIMIZATION";
  experiment: string;
  optimization: string | null;
  name: string;
  round: number;
  limit: number;
};
type Run = {
  origin?: Origin | null;
  plan: Plan;
  state: string;
  stopping: boolean;
  submitted: string;
  ended: string | null;
  apps: Application[];
  log: string;
  issue: string;
  output: string[];
};
type Actions = {
  go: (page: "jobs" | "data" | "runs") => void;
  binding: Binding | null;
  work: ReturnType<typeof useJobs>;
};
export function useJobs(scope: string) {
  const [drafts, setDrafts] = useState<Partial<Record<Template, Draft>>>({});
  const [current, setCurrent] = useState<Template>("wordcount");
  const [selected, select] = useState(
    () => new URLSearchParams(location.search).get("run") ?? "",
  );
  useEffect(() => {
    setDrafts({});
    setCurrent("wordcount");
    select(new URLSearchParams(location.search).get("run") ?? "");
  }, [scope]);
  function setDraft(draft: Draft) {
    setCurrent(draft.template);
    setDrafts((all) => ({ ...all, [draft.template]: draft }));
  }
  function choose(template: Template, input?: string) {
    if (!input) return setCurrent(template);
    setDraft({
      template,
      name: t(templates[template].label),
      queue: "default",
      ...drafts[template],
      input,
    });
  }
  return {
    draft: drafts[current],
    wouldReplace(draft: Draft) {
      const prior = drafts[draft.template];
      return (
        !!prior &&
        (draft.input !== prior.input ||
          draft.name !== prior.name ||
          draft.queue !== prior.queue)
      );
    },
    current,
    setDraft,
    selected,
    select,
    choose,
  };
}
function fields(entries: string[][]) {
  return (
    <div className="work-fields">
      {entries.map(([name, value]) => (
        <div className="row field" key={name}>
          <span>{name}</span>
          <b>{value}</b>
        </div>
      ))}
    </div>
  );
}
const locationName = (b: Binding) =>
  b.target.mode === "ssh"
    ? "SSH · " + b.actor + "@" + b.target.host + ":" + b.target.port
    : l("本地客户端", "Local client") + " · " + b.actor;
function format(d: InputFile) {
  return d.name + " · v" + d.version + " · " + d.rows + " " + l("行", "rows");
}
function outputHint(template: Template) {
  switch (template) {
    case "wordcount":
      return l("统计每个单词出现的次数。", "Count occurrences of each word.");
    case "keywords":
      return l(
        "将英文转为小写，统计每个搜索词出现的次数。",
        "Lowercase and count each search term.",
      );
    case "access":
      return l(
        "按 HTTP 状态码统计请求数。",
        "Count requests by HTTP status code.",
      );
    case "sales":
      return l(
        "按商品品类汇总订单数和销售额（分）。",
        "Group order counts and sales in cents by category.",
      );
    case "daily":
      return l(
        "按日期汇总订单数和销售额（分）。需要安装 Hive CLI。",
        "Group order counts and sales in cents by date. Requires Hive CLI.",
      );
  }
}
function time(value: string | number) {
  return new Date(value).toLocaleString("sv-SE", { hour12: false });
}
export function LiveSetup({
  binding,
  work,
  go,
  access,
}: Actions & { access: React.ReactNode }) {
  const [files, setFiles] = useState<InputFile[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, fail] = useState("");
  const [review, setReview] = useState<Plan | null>(null);
  const [expired, setExpired] = useState(false);
  const [adding, add] = useState(false);
  const [attempt, retry] = useState(0);
  const mounted = useRef(true);
  const { choose, setDraft } = work;
  const draft = work.draft ?? {
    name: t(templates[work.current].label),
    template: work.current,
    input: "",
    queue: "default",
  };
  const list = useVisibleChoice(draft.template + files.length);
  const item = templates[draft.template];
  const unavailable = !!binding && missingHive(binding, draft.template);
  const compatible = files.filter((d) => d.kind === item.input);
  const file =
    compatible.find((f) => f.id === draft.input) ??
    (!draft.input ? compatible[0] : undefined);
  const validQueue = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,63}$/.test(draft.queue);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!binding) return;
    setBusy(true);
    fail("");
    api<InputFile[]>("/data")
      .then((items) => {
        setFiles(items);
        setLoaded(true);
      })
      .catch((e) => fail(problem(e)))
      .finally(() => setBusy(false));
  }, [attempt, binding]);
  // Pin the default input before the form accepts edits. A deferred update
  // with an earlier draft could otherwise replace the first keystrokes.
  useLayoutEffect(() => {
    if (file && !draft.input) setDraft({ ...draft, input: file.id });
  }, [draft.template, draft.input, file?.id]);
  function edit(change: Partial<Draft>) {
    fail("");
    setDraft({ ...draft, ...change });
    setExpired(false);
    setReview(null);
  }
  async function submit() {
    if (
      !binding ||
      !file ||
      unavailable ||
      busy ||
      !validQueue ||
      !draft.name.trim()
    )
      return;
    fail("");
    setBusy(true);
    try {
      if (!review || expired) {
        const plan = await api<Plan>("/reviews", "POST", {
          ...draft,
          input: file.id,
        });
        if (plan.binding.checked !== binding.checked)
          throw Error("SOURCE_CHANGED");
        setExpired(false);
        setReview(plan);
      } else {
        const run = await api<Run>("/runs/" + review.id, "POST");
        if (!mounted.current) return;
        work.select(run.plan.id);
        go("runs");
      }
    } catch (e) {
      if (e instanceof Error && e.message === "REVIEW_EXPIRED")
        setExpired(true);
      fail(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="studio-grid live-work">
      <section className="panel studio" data-glass=".56">
        <div className="row">
          <h2>{t("Choose template")}</h2>
        </div>
        <div className="studio-list" ref={list}>
          {templateIds.map((id) => (
            <button
              key={id}
              aria-pressed={draft.template === id}
              disabled={!!binding && (busy || !loaded)}
              onClick={() => {
                if (draft.template === id) return;
                setReview(null);
                setExpired(false);
                fail("");
                choose(id);
              }}
            >
              <span className="studio-icon">
                <FileCheck2 size={20} />
              </span>
              <span>
                <b>{t(templates[id].label)}</b>
                <small>
                  {templates[id].engine} ·{" "}
                  {!binding
                    ? formatLabel(templates[id].input)
                    : missingHive(binding, id)
                      ? l("未检测到 Hive CLI", "Hive CLI not found")
                      : loaded
                        ? files.filter((f) => f.kind === templates[id].input)
                            .length + l(" 份输入", " inputs")
                        : busy
                          ? t("Loading")
                          : "—"}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
        {binding && (
          <details className="work-location">
            <summary>{locationName(binding)}</summary>
            <code>
              {binding.fs}
              {binding.target.root}
            </code>
          </details>
        )}
      </section>
      {!binding ? (
        <section className="panel studio template-preview" data-glass=".61">
          <div className="row">
            <h2>{t(item.label)}</h2>
            <small>{item.engine}</small>
          </div>
          <h3>
            {l("输入格式", "Input format")} · {formatLabel(item.input)}
          </h3>
          <p>{formatHint(item.input)}</p>
          <h3>{l("统计结果", "Output")}</h3>
          <p>{outputHint(draft.template)}</p>
          {access}
        </section>
      ) : (
        <section className="panel studio" data-glass=".61">
          <div className="row">
            <h2>{review ? t("Review settings") : t("New job")}</h2>
            <small>{item.engine}</small>
          </div>
          <p>
            {review
              ? l(
                  "这将向真实集群提交作业，占用队列资源。",
                  "This runs on the live cluster and uses queue resources.",
                )
              : l(
                  "先核对参数和输入，确认后才会提交到 YARN。",
                  "Review the settings and input before submitting to YARN.",
                )}
          </p>
          {unavailable && (
            <p role="alert">
              {l(
                "此模板需要 Hive CLI。请在客户端安装 Hive 后重新检查并启用，或选择 MapReduce 模板。",
                "Install Hive CLI and verify the client again, or choose a MapReduce template.",
              )}
            </p>
          )}
          {review ? (
            <div className="review">
              {fields([
                [t("Job name"), review.draft.name],
                [t("Templates"), t(item.label)],
                [l("执行端", "Client"), locationName(review.binding)],
                [l("集群 ID", "Cluster ID"), review.binding.cluster],
                [t("Queue"), review.draft.queue],
                [t("Input version"), format(review.data)],
                ["SHA-256", review.data.sha],
                [l("输出目录", "Output"), review.output],
                [
                  countLabel(draft.template) +
                    l(" / 跳过行数", " / rejected rows"),
                  review.expected.units + " / " + review.expected.invalid,
                ],
              ])}
              <div className="footer">
                <button
                  className="more"
                  onClick={() => edit({})}
                  disabled={busy}
                >
                  {t("Edit settings")}
                </button>
                <button className="primary" onClick={submit} disabled={busy}>
                  <Play size={16} />
                  {expired
                    ? l("重新核对作业", "Review again")
                    : l("确认提交到 YARN", "Submit to YARN")}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="studio-controls">
                <label>
                  {t("Job name")}
                  <input
                    maxLength={64}
                    value={draft.name}
                    disabled={busy}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                </label>
                <label>
                  {t("Queue")}
                  <input
                    maxLength={64}
                    value={draft.queue}
                    aria-invalid={!validQueue}
                    disabled={busy}
                    onChange={(e) => edit({ queue: e.target.value })}
                  />
                </label>
              </div>
              {!draft.name.trim() && (
                <p role="alert">{l("请输入作业名称。", "Enter a job name.")}</p>
              )}
              {!validQueue && <p role="alert">{problem(Error("BAD_QUEUE"))}</p>}
              <div className="studio-controls vertical">
                <div className="row input-heading">
                  <label htmlFor="job-input-version">
                    {t("Input version")}
                  </label>
                  <button
                    className="more"
                    onClick={() => add(true)}
                    disabled={busy || !loaded}
                    aria-haspopup="dialog"
                  >
                    <Plus size={15} />
                    {l("添加输入", "Add input")}
                  </button>
                </div>
                <GlassSelect
                  id="job-input-version"
                  value={file?.id ?? ""}
                  disabled={busy || !compatible.length}
                  onChange={(input) => edit({ input })}
                  placeholder={
                    !loaded && busy
                      ? t("Loading")
                      : !loaded
                        ? l("读取失败", "Load failed")
                        : !compatible.length
                          ? l("暂无兼容版本", "No compatible inputs")
                          : l("选择兼容版本", "Choose an input")
                  }
                  options={compatible.map((f) => ({
                    value: f.id,
                    label: format(f),
                  }))}
                />
              </div>
              {file ? (
                <details className="input-check">
                  <summary>
                    {l("查看输入校验值", "Input checksum")} · SHA-256
                  </summary>
                  <code>{file.sha}</code>
                </details>
              ) : (
                !busy &&
                !error && (
                  <p role="status">
                    {draft.input
                      ? l(
                          "原输入已不可用，请重新选择或添加输入。",
                          "The previous input is unavailable. Select or add a version.",
                        )
                      : l(
                          "点击「添加输入」即可为当前模板上传文件。",
                          "Use Add input to upload a file for this template.",
                        )}
                  </p>
                )
              )}
              <div className="footer">
                <small>
                  {l(
                    "确认前检查权限、文件摘要和输出路径",
                    "Checks access, input digest and output path",
                  )}
                </small>
                <button
                  className="primary"
                  disabled={
                    !file ||
                    unavailable ||
                    busy ||
                    !draft.name.trim() ||
                    !validQueue
                  }
                  onClick={submit}
                >
                  {t("Review job")}
                  <ArrowRight size={16} />
                </button>
              </div>
            </>
          )}
          {busy && (
            <p role="status">{l("正在访问集群…", "Contacting cluster…")}</p>
          )}
          {error && <p role="alert">{error}</p>}
          {!loaded && !busy && (
            <button className="soft" onClick={() => retry(attempt + 1)}>
              {l("重新读取输入", "Retry inputs")}
            </button>
          )}
        </section>
      )}
      {binding && adding && (
        <AddInput
          template={draft.template}
          binding={binding}
          close={() => add(false)}
          written={(saved) => {
            setFiles([saved, ...files.filter((f) => f.id !== saved.id)]);
            edit({ input: saved.id });
            add(false);
          }}
        />
      )}
    </div>
  );
}
export function stateLabel(state: string) {
  const names: Record<string, string> = {
    PENDING: "未提交",
    READY: "待确认",
    INCOMPLETE: "未完成",
    DRAINING: "等待已提交的作业结束",
    BUDGET_EXHAUSTED: "已达提交上限",
    QUEUED: "待提交",
    SUBMITTING: "提交中",
    WAITING: "等待 YARN 调度",
    ACCEPTED: "等待调度",
    SUBMITTED: "已提交",
    FINISHED: "已结束",
    KILLED: "已终止",
    RUNNING: "运行中",
    STOPPING: "停止中",
    CANCELLED: "已取消",
    FAILED: "失败",
    UNKNOWN: "待核实",
    SUCCEEDED: "成功",
  };
  return l(names[state] ?? state, state);
}
function Output({ run }: { run: Run }) {
  const type = run.plan.draft.template;
  const money = type === "sales" || type === "daily";
  const headers = [
    t(templates[type].key),
    money ? t("Orders") : t("Count"),
    ...(money ? [l("金额（分）", "Amount (cents)")] : []),
  ];
  const csv = [headers, ...run.output.map((row) => row.split("\t"))]
    .map((r) =>
      r
        .map(
          (cell) =>
            '"' +
            (/^[=+@-]/.test(cell) ? "'" : "") +
            cell.replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
  return (
    <>
      <div className="row result-head">
        <h3>
          {run.state === "SUCCEEDED"
            ? l("输出已核验", "Verified output")
            : l("实际输出", "Observed output")}
        </h3>
        <a
          className="more"
          href={
            "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + csv)
          }
          download={type + "-" + run.plan.id + ".csv"}
        >
          <Download size={15} />
          {t("Download CSV")}
        </a>
      </div>
      <p>
        {countLabel(type)} {run.plan.expected.units} ·{" "}
        {l("跳过行数", "Rejected rows")} {run.plan.expected.invalid}{" "}
        {money ? " · ¥" + (run.plan.expected.cents / 100).toFixed(2) : ""}
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {headers.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {run.output.map((line, index) => (
              <tr key={index}>
                {line.split("\t").map((x, i) => (
                  <td key={i}>{x}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
type Source = "MANUAL" | Origin["kind"];
const sourceLabel = (source: Source) =>
  source === "MANUAL"
    ? l("单次作业", "Standalone")
    : source === "EXPERIMENT"
      ? l("性能实验", "Experiment")
      : l("自动优化", "Optimization");
function runContext(origin: Origin) {
  if (origin.kind === "OPTIMIZATION")
    return l(
      `第 ${origin.round} 轮 · 并发 ${origin.limit}`,
      `Round ${origin.round} · Limit ${origin.limit}`,
    );
  const group = Math.ceil(origin.round / 2);
  return (
    l(`第 ${group} 组`, `Pair ${group}`) +
    (origin.round % 2
      ? l(" · 串行", " · Serial")
      : l(" · 并发 ", " · Parallel ×") + origin.limit)
  );
}

function ParentLink({ origin, active }: { origin: Origin; active: boolean }) {
  const params = new URLSearchParams({ experiment: origin.experiment });
  if (origin.optimization) {
    params.set("view", "optimize");
    params.set("optimization", origin.optimization);
  }
  return (
    <div className="parent-run">
      <div>
        <b>{origin.name}</b>
        <small>
          {sourceLabel(origin.kind)} · {runContext(origin)}
        </small>
        {active && (
          <small>
            {origin.optimization
              ? l(
                  "如需停止，请在优化页停止整轮优化。",
                  "To stop, open the optimization and stop the entire search.",
                )
              : l(
                  "如需停止，请在实验页停止整个实验。",
                  "To stop, open the experiment and stop it there.",
                )}
          </small>
        )}
      </div>
      <a
        className="soft"
        href={"?" + params + "#experiments"}
        target="_blank"
        rel="noreferrer"
      >
        {origin.optimization
          ? l("查看优化", "Open optimization")
          : l("查看实验", "Open experiment")}
        <ArrowUpRight size={14} />
      </a>
    </div>
  );
}

export function LiveRuns({
  binding,
  work,
  go,
  observedCluster,
}: Actions & { observedCluster: string | null }) {
  const [runs, show] = useState<Run[] | null>(null);
  const [error, fail] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Source | "">("");
  const [stateFilter, setStateFilter] = useState<"active" | "failed" | "">("");
  const activeOnly = stateFilter === "active";
  const failuresOnly = stateFilter === "failed";
  const [retry, refresh] = useState(0);
  const matches =
    runs?.filter(
      (r) =>
        (!source || (r.origin?.kind ?? "MANUAL") === source) &&
        [
          r.plan.draft.name,
          t(templates[r.plan.draft.template].label),
          r.origin?.name,
          r.origin?.experiment,
          r.origin?.optimization,
          r.plan.draft.queue,
          r.plan.data.name,
          r.plan.id,
          r.plan.binding.target.mode,
          stateLabel(r.state),
          r.state,
          ...r.apps.map((a) => a.id),
        ]
          .join(" ")
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    ) ?? [];
  const failureCount = matches.filter((r) => r.state === "FAILED").length;
  const activeCount = matches.filter((r) => !r.ended).length;
  const visible = matches.filter(
    (r) => (!failuresOnly || r.state === "FAILED") && (!activeOnly || !r.ended),
  );
  function clearFilters() {
    setQuery("");
    setSource("");
    setStateFilter("");
  }
  // A link to a missing run must never act on a different run.
  const filtering =
    !!source || activeOnly || failuresOnly || query.trim().length > 0;
  const run =
    visible.find((r) => r.plan.id === work.selected) ??
    (filtering || !work.selected ? visible[0] : undefined);
  const selectedId = run?.plan.id;
  useEffect(() => {
    if (!runs) return;
    if (selectedId && work.selected !== selectedId) work.select(selectedId);
    const url = new URL(location.href);
    if (url.hash !== "#runs") return;
    const id = selectedId ?? (filtering ? "" : work.selected);
    if ((url.searchParams.get("run") ?? "") === id) return;
    if (id) url.searchParams.set("run", id);
    else url.searchParams.delete("run");
    history.replaceState(history.state, "", url);
  }, [selectedId, filtering, work.selected, !!runs]);
  const list = useVisibleChoice(
    JSON.stringify([
      selectedId,
      query,
      source,
      activeOnly,
      failuresOnly,
      runs?.length,
    ]),
  );
  useEffect(() => {
    let gone = false,
      timer = 0;
    async function load() {
      try {
        const data = await api<Run[]>("/runs?includeOrigin=true");
        if (!gone) {
          show(data);
          fail("");
          timer = window.setTimeout(
            load,
            data.some((r) => !r.ended) ? 2000 : 9000,
          );
        }
      } catch (e) {
        if (!gone) {
          fail(problem(e));
          timer = window.setTimeout(load, 5000);
        }
      }
    }
    void load();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [retry]);
  if (!runs)
    return (
      <section className="panel studio empty" data-glass=".61">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className="soft" onClick={() => refresh((x) => x + 1)}>
              {l("重试", "Retry")}
            </button>
          </>
        ) : (
          <p role="status">{t("Loading")}</p>
        )}
      </section>
    );
  if (!runs.length && !work.selected)
    return (
      <section className="panel studio empty" data-glass=".61">
        <h2>{l("暂无运行记录", "No jobs yet")}</h2>
        {binding && (
          <button className="primary" onClick={() => go("jobs")}>
            {t("New job")}
            <ArrowRight size={15} />
          </button>
        )}
      </section>
    );
  return (
    <div className="studio-grid live-work">
      <section className="panel studio" data-glass=".58">
        <div className="row">
          <h2>
            {l("运行记录", "Job history")}{" "}
            <span className="studio-count">{visible.length}</span>
          </h2>
          <button
            className="soft"
            aria-label={l("刷新记录", "Refresh jobs")}
            onClick={() => refresh((n) => n + 1)}
          >
            <RefreshCw size={15} />
          </button>
        </div>
        <div className="studio-controls vertical filter-runs">
          <input
            type="search"
            aria-label={l("搜索运行记录", "Search jobs")}
            placeholder={l(
              "作业名、文件名、队列或 ID",
              "Job, file, queue or ID",
            )}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="run-filters">
            <GlassSelect<Source | "">
              aria-label={l("作业来源", "Job source")}
              value={source}
              onChange={setSource}
              options={[
                { value: "", label: l("全部来源", "All sources") },
                ...(["MANUAL", "EXPERIMENT", "OPTIMIZATION"] as const).map(
                  (kind) => ({ value: kind, label: sourceLabel(kind) }),
                ),
              ]}
            />
            {(activeCount > 0 || activeOnly) && (
              <button
                className="active-filter"
                aria-pressed={activeOnly}
                onClick={() => setStateFilter(activeOnly ? "" : "active")}
              >
                {l("未结束", "Active")} · {activeCount}
              </button>
            )}
            {(failureCount > 0 || failuresOnly) && (
              <button
                className="failure-filter"
                aria-pressed={failuresOnly}
                onClick={() => setStateFilter(failuresOnly ? "" : "failed")}
              >
                {l("仅失败", "Failed only")} · {failureCount}
              </button>
            )}
            {filtering && (
              <button className="more" onClick={clearFilters}>
                {t("Clear filters")}
              </button>
            )}
          </div>
        </div>
        <div className="studio-list" ref={list}>
          {visible.map((r) => (
            <button
              key={r.plan.id}
              aria-pressed={r.plan.id === selectedId}
              onClick={() => work.select(r.plan.id)}
            >
              <span
                className={
                  r.state === "FAILED" ? "studio-icon failed" : "studio-icon"
                }
              >
                {r.state === "FAILED" ? (
                  <CircleAlert size={19} />
                ) : (
                  <TerminalSquare size={19} />
                )}
              </span>
              <span>
                <b>
                  {r.origin
                    ? t(templates[r.plan.draft.template].label)
                    : r.plan.draft.name}
                </b>
                {r.origin && (
                  <small>
                    {r.origin.name} · {runContext(r.origin)}
                  </small>
                )}
                <small>
                  {sourceLabel(r.origin?.kind ?? "MANUAL")} ·{" "}
                  {stateLabel(r.state)} · {time(r.submitted).slice(5)}
                </small>
              </span>
              <ChevronRight size={15} />
            </button>
          ))}
        </div>
      </section>
      {run ? (
        <RunDetails
          key={run.plan.id}
          run={run}
          cluster={observedCluster ?? binding?.cluster ?? null}
          readOnly={!binding}
          runs={runs}
          work={work}
          go={go}
          onCompare={(id) => {
            clearFilters();
            work.select(id);
          }}
          error={error}
          reload={() => refresh((v) => v + 1)}
        />
      ) : (
        <section className="panel studio empty" data-glass=".62">
          <h2 role="status">
            {filtering
              ? l("没有匹配的记录。", "No matching runs.")
              : l(
                  "当前连接中找不到这条运行记录。",
                  "Run not found on this connection.",
                )}
          </h2>
          {error && <p role="alert">{error}</p>}
          <button
            className="soft"
            onClick={() => {
              if (filtering) {
                clearFilters();
              } else work.select("");
            }}
          >
            {filtering
              ? l("重置全部筛选", "Reset all filters")
              : l("查看全部运行", "View all runs")}
          </button>
        </section>
      )}
    </div>
  );
}

function RunDiagnosis({ run }: { run: Run }) {
  const finding = diagnose(run);
  if (!finding) return null;
  const [title, enTitle, step, enStep] = advice[finding.cause];
  const sources = {
    issue: l("平台错误码", "Platform issue"),
    state: l("运行状态", "Run state"),
    app: l("关联应用", "Application"),
    log: l("客户端日志尾部", "Client log tail"),
  };
  return (
    <aside
      className="run-diagnosis"
      aria-label={l("本地诊断", "Local diagnosis")}
    >
      <div className="diagnosis-label">
        <Activity size={16} />
        {l("本地诊断", "Local diagnosis")}
        <span>{l("仅分析当前记录", "This run only")}</span>
      </div>
      <strong>{l(title, enTitle)}</strong>
      <p>{l(step, enStep)}</p>
      <div className="evidence-list">
        {finding.evidence.map((item, i) => (
          <details key={item.source + item.marker}>
            <summary>
              <b>E0{i + 1}</b> {sources[item.source]}
              {item.app && ` #${item.app}`}
              {item.line && l(` · 第 ${item.line} 行`, ` · Line ${item.line}`)}
            </summary>
            <code>{item.marker}</code>
            <small>
              {run.ended
                ? l("运行结束", "Run ended")
                : l("运行提交", "Submitted")}
              {" · "}
              {time(run.ended ?? run.submitted)}
            </small>
          </details>
        ))}
      </div>
    </aside>
  );
}

function RunDetails({
  cluster,
  readOnly,
  run,
  runs,
  work,
  go,
  onCompare,
  error,
  reload,
}: Omit<Actions, "binding"> & {
  cluster: string | null;
  readOnly: boolean;
  run: Run;
  runs: Run[];
  onCompare: (id: string) => void;
  error: string;
  reload: () => void;
}) {
  const [stopId, ask] = useState("");
  const [confirmCopy, setConfirmCopy] = useState(false);
  const [sending, setSending] = useState(false);
  const [stopError, fail] = useState("");
  const { plan } = run;
  const oldCluster = !!cluster && plan.binding.cluster !== cluster;
  function copyDraft() {
    work.setDraft(plan.draft);
    go("jobs");
  }
  const template = templates[plan.draft.template];
  const partner = runs.find(
    (other) =>
      other.state === "SUCCEEDED" &&
      other.plan.draft.template === plan.draft.template &&
      other.plan.binding.cluster === plan.binding.cluster &&
      other.plan.data.id === plan.data.id &&
      other.plan.binding.target.mode !== plan.binding.target.mode,
  );
  const matches =
    partner && JSON.stringify(partner.output) === JSON.stringify(run.output);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (run.ended) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [run.ended]);
  const elapsed = run.ended
    ? (Date.parse(run.ended) - Date.parse(run.submitted)) / 1000
    : Math.max(0, (now - Date.parse(run.submitted)) / 1000);
  return (
    <section className="panel studio" data-glass=".62">
      <div className="row">
        <h2>{run.origin ? t(template.label) : plan.draft.name}</h2>
        <span
          role="status"
          className={
            "badge " +
            (run.state === "SUCCEEDED"
              ? "green"
              : run.ended || run.issue
                ? "amber"
                : "blue")
          }
        >
          {stateLabel(run.state)}
        </span>
      </div>
      <p>
        {!run.origin && t(template.label) + " · "}
        {locationName(plan.binding)} · {l("队列 ", "Queue ")}
        {plan.draft.queue}
        <br />
        {time(run.submitted)} {run.ended && " → " + time(run.ended)}
      </p>
      {run.origin && (
        <ParentLink origin={run.origin} active={!readOnly && !run.ended} />
      )}
      {oldCluster && (
        <p className="history-note">
          {l(
            "此记录的集群 ID 与当前集群不同，已停用原应用链接。",
            "Application links are disabled because the cluster ID differs from the current cluster.",
          )}
        </p>
      )}
      {!readOnly && !oldCluster && (
        <div className="row run-actions">
          {run.ended ? (
            !run.origin &&
            (confirmCopy ? (
              <>
                <small>
                  {l(
                    "此模板已有不同的草稿。替换后仍需核对并确认提交。",
                    "This template has a different draft. You will still need to review and confirm submission.",
                  )}
                </small>
                <button className="soft" onClick={() => setConfirmCopy(false)}>
                  {l("保留原草稿", "Keep current draft")}
                </button>
                <button className="primary" onClick={copyDraft}>
                  {l("替换草稿", "Replace draft")}
                </button>
              </>
            ) : (
              <button
                className="primary"
                onClick={() => {
                  if (work.wouldReplace(plan.draft)) setConfirmCopy(true);
                  else copyDraft();
                }}
              >
                <RotateCcw size={15} />
                {l("沿用参数新建作业", "New job with these settings")}
              </button>
            ))
          ) : run.origin ? null : stopId === plan.id ? (
            <>
              <small>
                {l(
                  "将请求终止本次作业关联的全部 YARN 应用。",
                  "This requests termination of all YARN applications for this run.",
                )}
              </small>
              <button
                className="more"
                disabled={sending}
                onClick={() => ask("")}
              >
                {l("取消", "Cancel")}
              </button>
              <button
                className="primary"
                disabled={sending}
                onClick={async () => {
                  fail("");
                  setSending(true);
                  try {
                    await api("/runs/" + plan.id + "/stop", "POST");
                    ask("");
                    reload();
                  } catch (e) {
                    fail(problem(e));
                    setSending(false);
                  }
                }}
              >
                {l("确认停止关联应用", "Confirm stop")}
              </button>
            </>
          ) : (
            <button
              className="soft"
              disabled={run.stopping || sending}
              onClick={() => ask(plan.id)}
            >
              <Square size={14} />
              {run.stopping || sending
                ? l("正在停止…", "Stopping…")
                : l("停止作业", "Stop job")}
            </button>
          )}
        </div>
      )}
      <div className="job-stats">
        <div>
          <small>{l("输入行数", "Input rows")}</small>
          <b>{plan.data.rows.toLocaleString()}</b>
        </div>
        <div>
          <small>{l("YARN 应用", "Applications")}</small>
          <b>{run.apps.length}</b>
        </div>
        <div>
          <small>{l("总耗时", "Elapsed")}</small>
          <b>
            {!Number.isFinite(elapsed) || elapsed < 0
              ? "—"
              : elapsed.toFixed(1) + " s"}
          </b>
        </div>
      </div>
      {(stopError || error) && <p role="alert">{stopError || error}</p>}
      <RunDiagnosis run={run} />
      <details>
        <summary>
          {l("运行快照", "Run snapshot")} · {plan.id.slice(0, 8)}
        </summary>
        {fields([
          ["ID", plan.id],
          [t("Job name"), plan.draft.name],
          ["Cluster ID", plan.binding.cluster],
          [t("Input version"), format(plan.data)],
          ["SHA-256", plan.data.sha],
          [l("输出目录", "Output"), plan.output],
        ])}
      </details>
      {run.apps.map((app) => (
        <div className="run-source" key={app.id}>
          {oldCluster || !cluster ? (
            <code>{app.id}</code>
          ) : (
            <a
              target="_blank"
              rel="noreferrer"
              href={plan.binding.url + "/cluster/app/" + app.id}
            >
              {app.id} ↗
            </a>
          )}
          <span>
            {stateLabel(app.finished ? app.result : app.state)} ·{" "}
            {app.finished
              ? ((app.finished - app.started) / 1000).toFixed(2) + " s"
              : Math.round(app.progress) + "%"}
          </span>
          {!app.finished && (
            <progress aria-label={app.id} value={app.progress} max="100" />
          )}
        </div>
      ))}
      {run.state === "SUCCEEDED" && partner && (
        <div className="stage">
          <FileCheck2 size={16} />
          {matches
            ? l("本地与 SSH 结果逐行一致", "Local and SSH output match")
            : l("本地与 SSH 结果不一致", "Outputs differ")}
          <button className="more" onClick={() => onCompare(partner.plan.id)}>
            {l("查看对照记录", "Compare")} ↗
          </button>
        </div>
      )}
      {run.output.length > 0 && <Output run={run} />}
      <details>
        <summary>
          {l("客户端日志 · 最近 12 KiB", "Client log · last 12 KiB")}
        </summary>
        <div className="file-preview">
          <pre tabIndex={0}>{run.log || "—"}</pre>
        </div>
      </details>
    </section>
  );
}
