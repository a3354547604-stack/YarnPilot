import { QueuePicker, initialQueue, validQueueName } from "./QueuePicker";
import { TimingPanel } from "./RunTiming";
import { GlassSelect } from "./GlassSelect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Activity,
  ChevronLeft,
  ChevronRight,
  Download,
  FileCheck2,
  Play,
  RotateCcw,
  RefreshCw,
  Square,
  TerminalSquare,
  CircleAlert,
  LoaderCircle,
  Plus,
} from "lucide-react";
import { templates, templateIds, type Template } from "./templates";
import {
  AddInput,
  countLabel,
  jobInputs,
  defaultInput,
  inputOption,
  sizeLabel,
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
import { CopyButton } from "./CopyButton";
import { focusChoice } from "./ChoiceTrack";
import { localStamp as time } from "./work";
function ListSteps({ index, count, select, disabled }: {
  index: number;
  count: number;
  select: (index: number) => void;
  disabled?: boolean;
}) {
  if (count < 2 || index < 0) return null;
  return <div className="list-steps">
    <button className="soft" aria-label={l("上一项", "Previous item")} disabled={disabled || index === 0}
      onClick={() => select(index - 1)}><ChevronLeft size={16} /></button>
    <span aria-live="polite">{index + 1} / {count}</span>
    <button className="soft" aria-label={l("下一项", "Next item")} disabled={disabled || index === count - 1}
      onClick={() => select(index + 1)}><ChevronRight size={16} /></button>
  </div>;
}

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
type RunFilters = {
  query: string;
  source: Source | "";
  stateFilter: "active" | "failed" | "";
};
const allRuns: RunFilters = { query: "", source: "", stateFilter: "" };
export function useJobs(scope: string, queue: string) {
  const [drafts, setDrafts] = useState<Partial<Record<Template, Draft>>>({});
  const [current, setCurrent] = useState<Template>("wordcount");
  const [selected, select] = useState(
    () => new URLSearchParams(location.search).get("run") ?? "",
  );
  const [filters, setFilters] = useState(allRuns);
  const [dataQuery, setDataQuery] = useState("");
  const [path, go] = useState("inputs");
  const [picked, pick] = useState("");
  useEffect(() => {
    setDrafts({});
    setCurrent("wordcount");
    setFilters(allRuns);
    setDataQuery("");
    go("inputs");
    pick("");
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
      queue,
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
    filters,
    setFilters,
    data: { path, go, query: dataQuery, setQuery: setDataQuery, picked, pick },
    // Explicit destinations must take priority over a previous list filter.
    openRun(id: string) {
      setFilters(allRuns);
      select(id);
    },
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
function submittedRange(run: Run) {
  const start = time(run.submitted);
  if (!run.ended) return start;
  const end = time(run.ended);
  return (
    start +
    " → " +
    (end.slice(0, 10) === start.slice(0, 10) ? end.slice(11) : end)
  );
}
const locationName = (b: Binding) =>
  b.target.mode === "ssh"
    ? "SSH · " + b.actor + "@" + b.target.host + ":" + b.target.port
    : l("本地客户端", "Local client") + " · " + b.actor;
function format(d: InputFile) {
  return (
    d.name +
    (d.version > 0 ? l(" · 旧版 ", " · legacy ") + d.version : "") +
    " · " +
    d.rows +
    " " +
    l("行", "rows")
  );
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
export function LiveSetup({
  queues,
  binding,
  work,
  go,
  access,
}: Actions & { queues: string[]; access: React.ReactNode }) {
  const [files, setFiles] = useState<InputFile[]>([]);
  const [loadingInputs, setLoadingInputs] = useState(true);
  const [inputError, setInputError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [review, setReview] = useState<Plan | null>(null);
  const [expired, setExpired] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const jobName = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);
  function returnToDraft() {
    edit({});
    requestAnimationFrame(() => jobName.current?.focus());
  }
  const [adding, add] = useState(false);
  const [attempt, retry] = useState(0);
  const mounted = useRef(true);
  const { choose, setDraft } = work;
  const draft = work.draft ?? {
    name: t(templates[work.current].label),
    template: work.current,
    input: "",
    queue: initialQueue(queues),
  };
  const list = useVisibleChoice(draft.template + files.length);
  function chooseTemplate(id: Template) {
    if (draft.template === id) return;
    setReview(null);
    setExpired(false);
    fail("");
    choose(id);
  }
  const item = templates[draft.template];
  const unavailable = !!binding && missingHive(binding, draft.template);
  const compatible = jobInputs(files, draft.template, draft.input);
  const loaded = !loadingInputs && !inputError;
  const file =
    compatible.find((f) => f.id === draft.input) ??
    (!draft.input ? defaultInput(compatible, draft.template) : undefined);
  const validQueue = validQueueName(draft.queue);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!binding) return;
    let gone = false;
    setLoadingInputs(true);
    setInputError("");
    api<InputFile[]>("/data")
      .then((items) => {
        if (!gone) setFiles(items);
      })
      .catch((e) => {
        if (!gone) setInputError(problem(e));
      })
      .finally(() => {
        if (!gone) setLoadingInputs(false);
      });
    return () => {
      gone = true;
    };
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
      !loaded ||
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
        work.openRun(run.plan.id);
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
          <ListSteps index={templateIds.indexOf(draft.template)} count={templateIds.length}
            disabled={busy} select={i => chooseTemplate(templateIds[i])} />
        </div>
        <div className="studio-list" ref={list} onKeyDown={focusChoice}>
          {templateIds.map((id) => (
            <button
              key={id}
              aria-pressed={draft.template === id}
              disabled={busy}
              onClick={() => chooseTemplate(id)}
            >
              <span className="studio-icon">
                <FileCheck2 size={20} />
              </span>
              <span>
                <b>{t(templates[id].label)}</b>
                <small>
                  {templates[id].engine} ·{" "}
                  {binding && missingHive(binding, id)
                    ? l("未检测到 Hive CLI", "Hive CLI not found")
                    : formatLabel(templates[id].input)}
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
        <section
          className="panel studio template-preview"
          data-glass=".61"
          key={draft.template}
        >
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
        <section
          className="panel studio job-editor"
          data-glass=".61"
          aria-busy={busy}
          onKeyDown={(event) => {
            if (event.key === "Escape" && review && !busy) returnToDraft();
          }}
        >
          <div className="row">
            <h2 ref={heading} tabIndex={-1}>
              {review ? t("Review settings") : t("New job")}
            </h2>
            <small>{item.engine}</small>
          </div>
          <p key={draft.template} className="choice-summary">
            {review
              ? l(
                  "这将向真实集群提交作业，占用队列资源。",
                  "This runs on the live cluster and uses queue resources.",
                )
              : outputHint(draft.template)}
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
            <div className="review choice-summary">
              {fields([
                [t("Job name"), review.draft.name],
                [t("Templates"), t(item.label)],
                [l("执行端", "Client"), locationName(review.binding)],
                [t("Queue"), review.draft.queue],
                [l("输入文件", "Input file"), format(review.data)],
                [
                  countLabel(draft.template) +
                    l(" / 跳过行数", " / rejected rows"),
                  review.expected.units + " / " + review.expected.invalid,
                ],
              ])}
              <details>
                <summary>{l("文件路径与校验信息", "Paths and verification")}</summary>
                {fields([
                  [l("集群 ID", "Cluster ID"), review.binding.cluster],
                  [
                    l("输入路径", "Input path"),
                    review.binding.target.root +
                      "/" +
                      (review.data.meta?.path ??
                        "inputs/" + review.data.id + "/data"),
                  ],
                  ["SHA-256", review.data.sha],
                  [l("输出目录", "Output"), review.output],
                ])}
              </details>
              <div className="footer">
                <button
                  className="more"
                  onClick={returnToDraft}
                  disabled={busy}
                >
                  {t("Edit settings")}
                </button>
                <button className="primary" onClick={submit} disabled={busy}>
                  {busy ? (
                    <LoaderCircle className="busy-icon" size={16} />
                  ) : (
                    <Play size={16} />
                  )}
                  {busy
                    ? expired
                      ? l("正在核对…", "Reviewing…")
                      : l("正在提交…", "Submitting…")
                    : expired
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
                    ref={jobName}
                    value={draft.name}
                    aria-invalid={!draft.name.trim()}
                    disabled={busy}
                    onChange={(e) => edit({ name: e.target.value })}
                  />
                </label>
                <QueuePicker title={t("Queue")} names={queues} value={draft.queue}
                  disabled={busy} onChange={(queue) => edit({ queue })} />
              </div>
              {!draft.name.trim() && (
                <p role="alert">{l("请输入作业名称。", "Enter a job name.")}</p>
              )}
              {draft.queue && !validQueue && <p role="alert">{problem(Error("BAD_QUEUE"))}</p>}
              <div
                className="studio-controls vertical"
                aria-busy={loadingInputs}
              >
                <div className="row input-heading">
                  <span>
                    {l("输入文件", "Input file")} · {formatLabel(item.input)}
                    {loaded && compatible.length > 0 && (
                      <small className="version-total">
                        {" "}
                        ({compatible.length})
                      </small>
                    )}
                  </span>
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
                {loadingInputs ? (
                  <div className="input-progress" role="status">
                    <LoaderCircle className="busy-icon" size={16} />
                    {l("正在读取 HDFS 输入文件…", "Reading HDFS input files…")}
                  </div>
                ) : inputError ? (
                  <div className="input-retry">
                    <p role="alert">{inputError}</p>
                    <button className="soft" onClick={() => retry(attempt + 1)}>
                      <RefreshCw size={15} />
                      {l("重新读取输入", "Retry inputs")}
                    </button>
                  </div>
                ) : compatible.length ? (
                  <GlassSelect
                    id="job-input-version"
                    aria-label={l("输入文件", "Input file")}
                    value={file?.id ?? ""}
                    disabled={busy}
                    onChange={(input) => edit({ input })}
                    placeholder={l("选择输入文件", "Choose an input")}
                    options={compatible.map((f) => ({
                      value: f.id,
                      label: inputOption(f, draft.template),
                    }))}
                  />
                ) : (
                  <div className="input-progress" role="status">
                    {l("暂无此格式的输入。", "No inputs in this format. ")}
                    {formatHint(item.input)}
                  </div>
                )}
              </div>
              {file ? (
                <details className="input-check">
                  <summary>
                    {l("查看输入校验值", "Input checksum")} · SHA-256
                  </summary>
                  <code>{file.sha}</code>
                </details>
              ) : (
                loaded &&
                draft.input && (
                  <p role="status">
                    {l(
                      "原输入已不可用，请重新选择或添加输入。",
                      "The previous input is unavailable. Select or add a file.",
                    )}
                  </p>
                )
              )}
              <div className="footer">
                <small>
                  {l(
                    "核对后还需确认，才会提交到 YARN。",
                    "You’ll confirm before submitting to YARN.",
                  )}
                </small>
                <button
                  className="primary"
                  disabled={
                    !file ||
                    !loaded ||
                    unavailable ||
                    busy ||
                    !draft.name.trim() ||
                    !validQueue
                  }
                  onClick={submit}
                >
                  {busy ? (
                    <>
                      <LoaderCircle className="busy-icon" size={16} />
                      {l("正在核对…", "Reviewing…")}
                    </>
                  ) : (
                    <>
                      {t("Review job")}
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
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
const jobStates: Record<string, [string, string]> = {
  PENDING: ["未提交", "Pending"],
  READY: ["待确认", "Awaiting confirmation"],
  INCOMPLETE: ["未完成", "Incomplete"],
  DRAINING: ["等待已提交的作业结束", "Finishing submitted jobs"],
  BUDGET_EXHAUSTED: ["已达提交上限", "Job limit reached"],
  QUEUED: ["待提交", "Queued"],
  SUBMITTING: ["提交中", "Submitting"],
  WAITING: ["等待 YARN 调度", "Waiting for YARN"],
  ACCEPTED: ["等待调度", "Accepted"],
  SUBMITTED: ["已提交", "Submitted"],
  FINISHED: ["已结束", "Finished"],
  KILLED: ["已终止", "Killed"],
  RUNNING: ["运行中", "Running"],
  STOPPING: ["停止中", "Stopping"],
  CANCELLED: ["已取消", "Cancelled"],
  FAILED: ["失败", "Failed"],
  UNKNOWN: ["待核实", "Unconfirmed"],
  SUCCEEDED: ["成功", "Succeeded"],
};
export function stateLabel(state: string) {
  return Object.hasOwn(jobStates, state) ? l(...jobStates[state]) : state;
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
  const { query, source, stateFilter } = work.filters;
  function filter(change: Partial<RunFilters>) {
    work.setFilters((prior) => ({ ...prior, ...change }));
  }
  const activeOnly = stateFilter === "active";
  const failuresOnly = stateFilter === "failed";
  const [retry, refresh] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const search = query.trim().toLowerCase();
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
          r.plan.data.sha,
          r.plan.id,
          r.plan.binding.target.mode,
          stateLabel(r.state),
          r.state,
          ...r.apps.map((a) => a.id),
        ]
          .join(" ")
          .toLowerCase()
          .includes(search),
    ) ?? [];
  const failureCount = matches.filter((r) => r.state === "FAILED").length;
  const activeCount = matches.filter((r) => !r.ended).length;
  const visible = matches.filter(
    (r) => (!failuresOnly || r.state === "FAILED") && (!activeOnly || !r.ended),
  );
  function clearFilters() {
    work.setFilters(allRuns);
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
          setRefreshing(false);
          fail("");
          timer = window.setTimeout(
            load,
            data.some((r) => !r.ended) ? 2000 : 9000,
          );
        }
      } catch (e) {
        if (!gone) {
          fail(problem(e));
          setRefreshing(false);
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
            <span className="studio-count">
              {visible.length}
              {filtering && " / " + runs.length}
            </span>
          </h2>
          <button
            className="soft"
            aria-label={l("刷新记录", "Refresh jobs")}
            disabled={refreshing}
            aria-busy={refreshing}
            onClick={() => {
              setRefreshing(true);
              refresh((n) => n + 1);
            }}
          >
            <RefreshCw
              size={15}
              className={refreshing ? "busy-icon" : undefined}
            />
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
            onChange={(e) => filter({ query: e.target.value })}
          />
          <div className="run-filters">
            <GlassSelect<Source | "">
              aria-label={l("作业来源", "Job source")}
              value={source}
              onChange={(source) => filter({ source })}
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
                onClick={() =>
                  filter({ stateFilter: activeOnly ? "" : "active" })
                }
              >
                {l("未结束", "Active")} · {activeCount}
              </button>
            )}
            {(failureCount > 0 || failuresOnly) && (
              <button
                className="failure-filter"
                aria-pressed={failuresOnly}
                onClick={() =>
                  filter({ stateFilter: failuresOnly ? "" : "failed" })
                }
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
        <ListSteps index={visible.findIndex(r => r.plan.id === selectedId)} count={visible.length}
          select={i => work.select(visible[i].plan.id)} />
        <div
          className="studio-list run-list"
          ref={list}
          onKeyDown={focusChoice}
        >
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
                {r.origin ? (
                  <small>
                    {sourceLabel(r.origin.kind)} · {r.origin.name} ·{" "}
                    {runContext(r.origin)}
                  </small>
                ) : (
                  <small className="run-filename" title={format(r.plan.data)}>
                    <span>{r.plan.data.name}</span>
                  </small>
                )}
                <small>
                  {stateLabel(r.state)} · {time(r.submitted).slice(5)}
                  {search.length >= 4 && r.plan.id.toLowerCase().includes(search) &&
                    <> · <code>{r.plan.id.slice(0, 8)}</code></>}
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
          binding={binding}
          readOnly={!binding}
          runs={runs}
          work={work}
          go={go}
          onCompare={work.openRun}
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
  binding,
  cluster,
  readOnly,
  run,
  runs,
  work,
  go,
  onCompare,
  error,
  reload,
}: Actions & {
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
  const actionButton = useRef<HTMLButtonElement>(null);
  function cancelAction() {
    if (sending) return;
    ask("");
    setConfirmCopy(false);
    requestAnimationFrame(() =>
      actionButton.current?.focus({ preventScroll: true }),
    );
  }
  const { plan } = run;
  const root = binding?.target.root;
  const directory =
    root && plan.output?.startsWith(root + "/")
      ? plan.output.slice(root.length + 1)
      : "";
  const canBrowse =
    binding &&
    plan.binding.profile === binding.profile &&
    plan.binding.fs === binding.fs &&
    plan.binding.actor === binding.actor &&
    plan.binding.target.root === root &&
    /^(outputs|runs)(\/[a-zA-Z0-9_-]+)+$/.test(directory);
  const oldCluster = !!cluster && plan.binding.cluster !== cluster;
  type FileCheck = {
    state: string;
    currentId: string | null;
    name?: string;
    size?: number;
    path?: string;
  };
  const [check, setCheck] = useState<{ run: string; result: FileCheck }>();
  const status = check?.run === plan.id ? check.result : undefined;
  useEffect(() => {
    if (!run.ended || readOnly) return;
    let active = true;
    api<FileCheck>("/runs/" + plan.id + "/input-status")
      .then((result) => {
        if (active) setCheck({ run: plan.id, result });
      })
      .catch(() => {
        if (active)
          setCheck({
            run: plan.id,
            result: { state: "UNAVAILABLE", currentId: null },
          });
      });
    return () => {
      active = false;
    };
  }, [plan.id, run.ended, readOnly]);
  function copyDraft() {
    work.setDraft({
      ...plan.draft,
      input: status?.currentId || plan.draft.input,
    });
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
    <section className="panel studio run-detail" data-glass=".62">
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
      <p className="run-summary choice-summary">
        {!run.origin &&
          t(template.label) !== plan.draft.name &&
          t(template.label) + " · "}
        {locationName(plan.binding)} · {l("队列 ", "Queue ")}
        {plan.draft.queue}
        <br />
        {l("提交于 ", "Submitted ")}
        {submittedRange(run)}
        <br />
        {l("输入文件", "Input file")} · {format(plan.data)}
      </p>
      {status && status.state !== "SAME" && (
        <p className="history-note" role="status">
          {status.state === "MISSING"
            ? l(
                "原文件已删除或移走。历史记录已保留，重新运行前请选择输入。",
                "Original file missing. History is preserved. Choose another input to rerun.",
              )
            : status.state === "CHANGED"
              ? l(
                  "输入内容已变化。请核对当前文件后再运行。",
                  "Input changed. Review the current file before rerunning.",
                )
              : status.state === "RENAMED"
                ? l("输入文件已重命名。", "File renamed.")
                : l(
                    "暂时无法核对当前文件，以下为运行时记录。",
                    "Current input unavailable. Showing the recorded input.",
                  )}
          {status.name && (
            <>
              {" "}
              {status.name} · {sizeLabel(plan.data.size)} →{" "}
              {sizeLabel(status.size ?? 0)}
            </>
          )}
        </p>
      )}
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
        <div
          className="row run-actions"
          onKeyDown={(e) => {
            if (e.key === "Escape" && (confirmCopy || stopId)) cancelAction();
          }}
        >
          {run.ended ? (
            !run.origin &&
            (confirmCopy ? (
              <>
                <small>
                  {status?.state === "CHANGED"
                    ? l(
                        "沿用原参数，重新核对当前文件后再提交。",
                        "Review the current input with the recorded settings before submitting.",
                      )
                    : l(
                        "此模板已有不同的草稿。替换后仍需核对并确认提交。",
                        "This template has a different draft. You will still need to review and confirm submission.",
                      )}
                </small>
                <button className="soft" autoFocus onClick={cancelAction}>
                  {l("保留原草稿", "Keep current draft")}
                </button>
                <button className="primary" onClick={copyDraft}>
                  {status?.state === "CHANGED"
                    ? l("继续配置", "Continue")
                    : l("替换草稿", "Replace draft")}
                </button>
              </>
            ) : (
              <button
                className="soft"
                ref={actionButton}
                onClick={() => {
                  if (
                    work.wouldReplace({
                      ...plan.draft,
                      input: status?.currentId || plan.draft.input,
                    }) ||
                    status?.state === "CHANGED"
                  )
                    setConfirmCopy(true);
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
                autoFocus
                onClick={cancelAction}
              >
                {l("取消", "Cancel")}
              </button>
              <button
                className="soft remove"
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
                {sending
                  ? l("正在停止…", "Stopping…")
                  : l("确认停止关联应用", "Confirm stop")}
              </button>
            </>
          ) : (
            <button
              className="soft"
              ref={actionButton}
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
          <small>{l("作业总耗时", "Total job time")}</small>
          <b>
            {!Number.isFinite(elapsed) || elapsed < 0
              ? "—"
              : elapsed.toFixed(1) + " s"}
          </b>
        </div>
      </div>
      {run.ended && <TimingPanel key={plan.id} id={plan.id} />}
      {(stopError || error) && <p role="alert">{stopError || error}</p>}
      {canBrowse && run.ended && (
        <button
          className="more"
          onClick={() => {
            work.data.go(directory);
            work.data.setQuery("");
            work.data.pick("");
            go("data");
          }}
        >
          {l("查看输出目录", "Browse output directory")}{" "}
          <ArrowRight size={15} />
        </button>
      )}
      <RunDiagnosis run={run} />
      <details>
        <summary>
          {l("运行快照", "Run snapshot")}
        </summary>
        <div className="run-identifier">
          <code>{plan.id}</code>
          <CopyButton value={plan.id} label={l("复制运行 ID", "Copy run ID")} />
        </div>
        {fields([
          [t("Job name"), plan.draft.name],
          ["Cluster ID", plan.binding.cluster],
          [l("输入文件", "Input file"), format(plan.data)],
          [
            l("原始路径", "Recorded path"),
            plan.binding.target.root +
              "/" +
              (plan.data.meta?.path ?? "inputs/" + plan.data.id + "/data"),
          ],
          [l("文件大小", "Size"), sizeLabel(plan.data.size)],
          [
            l("运行环境", "Runtime"),
            [
              plan.binding.info?.hadoop,
              plan.binding.info?.java,
              plan.binding.actor,
            ]
              .filter(Boolean)
              .join(" · ") || "—",
          ],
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
          <CopyButton
            value={app.id}
            label={l("复制应用 ID", "Copy application ID") + " " + app.id}
          />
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
