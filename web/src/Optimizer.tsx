import { EnvironmentStatus, envReason, type Environment } from "./Environment";
import { GlassSelect } from "./GlassSelect";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  ChartNoAxesCombined,
  Check,
  CircleStop,
  Download,
  History,
  Play,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  api,
  say as l,
  localStamp as stamp,
  problem,
  type Binding,
} from "./work";
import { t } from "./locale";
import { templates } from "./templates";
import { stateLabel } from "./LiveJobs";
import type { Experiment, Round } from "./Experiments";
import "./optimizer.css";

type Rules = {
  candidates: number[];
  baseline: number;
  goal: "BATCH" | "CRITICAL";
  repeats: number;
  deadlineSeconds: number | null;
  timeoutSeconds: number;
  totalSeconds: number;
  maxRounds: number;
  thresholdPercent: number;
};
type Draft = {
  experiment: string;
  rules: Rules;
  revision: number;
  replay: number | null;
};
type FormDraft = {
  revision: number;
  id: string;
  rules: Rules;
  editing: Record<string, string>;
  budget?: number;
  source?: string;
};

// Only unsubmitted parameters survive tab changes. History, permissions,
// policy revision and every confirmation are always read again.
export function useOptimizationDrafts(scope: string) {
  const [drafts, setDrafts] = useState<Record<string, FormDraft>>({});
  useEffect(() => setDrafts({}), [scope]);
  return {
    get: (id: string) => drafts[id],
    save: (id: string, draft: FormDraft) =>
      setDrafts((prev) => ({ ...prev, [id]: draft })),
    clear: (id: string, token: string) =>
      setDrafts((prev) => {
        if (prev[id]?.id !== token) return prev;
        const updated = { ...prev };
        delete updated[id];
        return updated;
      }),
  };
}
export type OptimizationDrafts = ReturnType<typeof useOptimizationDrafts>;
type Measurement = Pick<Round, "limit" | "elapsedMs" | "criticalMs"> & {
  issue: string;
};
type Trial = Measurement & {
  phase: string;
  started: string;
  ended: string | null;
  load: Round["load"];
};
type Search = {
  id: string;
  created: string;
  started: string | null;
  ended: string | null;
  state: string;
  issue: string;
  draft: Draft;
  trials: Trial[];
};
type Result = {
  environment?: Environment;
  search: Search;
  candidates: (Measurement & { count: number })[];
  verdict: {
    reason: string;
    winner: number | null;
    gain: number | null;
    retestGain: number | null;
  } | null;
  runs: { id: string | null; state: string; apps: string[] }[][];
};
type Version = {
  number: number;
  limit: number;
  search: string;
  restoredFrom: number | null;
  created: string;
};
type Page = {
  items: Result[];
  versions: Version[];
  activeExperiment: string | null;
};

const sec = (n: number | null) =>
  n == null ? "—" : (n / 1000).toFixed(2) + " s";
const gain = (n: number | null, threshold: number) => {
  if (n == null) return "—";
  const percent = n * 100;
  // Don't round a near miss up to the required gain (or hide a narrow pass).
  const near = Math.abs(percent - threshold) < 0.05;
  const shown = percent.toFixed(near ? 4 : 1);
  if (Number(shown) === threshold && percent !== threshold)
    return (percent < threshold ? "< " : "> ") + threshold + "%";
  return (n > 0 ? "+" : "") + shown + "%";
};
const key = () => crypto.randomUUID().replaceAll("-", "");
const path = "/optimizations";
const count = (r: Rules) => r.candidates.length * r.repeats + 2;
function label(code: string) {
  if (envReason(code)) return envReason(code);
  const copy: Record<string, [string, string]> = {
    READY: ["待确认", "Ready"],
    RUNNING: ["运行中", "Running"],
    STOPPING: ["正在核实停止结果", "Stopping"],
    CANCELLED: ["已停止", "Stopped"],
    INCOMPLETE: ["检查不完整", "Incomplete"],
    FINISHED: ["已完成", "Finished"],
    FAILED: ["执行失败", "Failed"],
    BUDGET_EXHAUSTED: ["轮数预算已用完", "Round budget exhausted"],
    TOTAL_TIMEOUT: ["已达总时限", "Time budget reached"],
    ROUND_TIMEOUT: ["单轮超时", "Round timed out"],
    PENDING: ["等待更多轮次", "Pending"],
    DEADLINE: ["关键作业超时", "Missed deadline"],
    OUTPUT_MISMATCH: ["输出不一致", "Output mismatch"],
    MISSING_APP: ["应用记录缺失", "Missing app"],
    RECOMMENDED: ["收益通过复测", "Gain confirmed"],
    BASELINE_LATE: [
      "基线的关键作业超时，候选方案通过复测",
      "Baseline missed the deadline. Alternative verified.",
    ],
    UNSTABLE_BASELINE: ["基线不稳定，无法确认收益", "Unstable baseline"],
    NO_CANDIDATE: ["没有符合约束的候选方案", "No eligible candidate"],
    KEEP_BASELINE: ["保留基线", "Keep the baseline"],
    LOAD_CHANGED: [
      "起点负载不一致，暂不推荐",
      "Starting loads differ. No recommendation.",
    ],
    NO_GAIN: [
      "搜索和复测的降幅须都超过门槛，本次保留基线",
      "Gain did not consistently exceed the threshold.",
    ],
    RETEST_FAILED: [
      "复测未通过，保留基线",
      "Verification failed. Keep the baseline.",
    ],
    SEARCH: ["搜索", "Search"],
    BASELINE: ["基线复测", "Baseline retest"],
    VERIFY: ["候选复测", "Candidate retest"],
    REPLAY: ["方案复跑", "Replay"],
    NO_NODES: ["无在线节点", "No active nodes"],
    SOURCE_CHANGED: ["集群已变化", "Cluster changed"],
    APP_MISMATCH: ["应用与运行不匹配", "Application mismatch"],
    RUN_MISMATCH: ["运行与方案不匹配", "Run does not match the plan"],
    INPUT_UNVERIFIED: ["执行副本无法核验，已停止比较。请检查集群和客户端日志。","Cannot verify the execution copy. Check cluster and client logs."],
    INPUT_CHANGED: ["输入完整性校验失败", "Input changed"],
    NOT_SUBMITTED: ["未提交", "Not submitted"],
    AWAIT_RETEST: ["等待独立复测", "Awaiting verification"],
    DENIED: ["集群拒绝访问", "Access denied by the cluster"],
    TIMEOUT: ["读取集群超时", "Cluster request timed out"],
    UNREACHABLE: ["无法连接集群", "Cluster unreachable"],
    EMPTY: ["集群未返回数据", "Empty cluster response"],
    HTTP_ERROR: ["集群请求失败", "Cluster request failed"],
    INVALID_RESPONSE: ["集群数据格式异常", "Invalid cluster response"],
    PARTIAL: ["起点负载数据不全", "Partial starting metrics"],
    INVALID_TIME: ["时间异常", "Invalid timing"],
    CLIENT_START_FAILED: ["无法启动作业客户端", "Job client failed to start"],
  };
  return copy[code] ? l(...copy[code]) : code;
}

function Budget({
  rules: r,
  exp,
  replay,
}: {
  rules: Rules;
  exp: Experiment;
  replay?: number | null;
}) {
  const rounds = replay ? 1 : r.maxRounds,
    jobs = rounds * exp.spec.tasks.length;
  return (
    <div className="optimizer-budget">
      <span>
        {l("最多执行", "At most")} <strong>{rounds}</strong> {l("轮", "rounds")}
      </span>
      <span>
        <strong>{jobs}</strong> {l("次作业", "jobs")}
      </span>
      <span>
        {l("预计", "Estimated")}{" "}
        <strong>
          {jobs +
            (exp.spec.tasks.some((x) => x.template === "daily") ? rounds : 0)}
        </strong>{" "}
        {l("个 YARN 应用", "YARN apps")}
      </span>
      <span>≤ {r.totalSeconds} s</span>
    </div>
  );
}

function Form({
  exp,
  version,
  save,
  busy,
  initial,
  draft,
  onDraft,
  revision,
  source,
}: {
  exp: Experiment;
  version?: Version;
  save: (rules: Rules, id: string) => void;
  busy: boolean;
  initial?: Rules;
  draft?: FormDraft;
  onDraft: (value: FormDraft) => void;
  revision: number;
  source?: string;
}) {
  const options = exp.spec.tasks.map((_, i) => i + 1);
  const baseline = version?.limit ?? 1;
  const defaults = options.filter(
    (x) => x !== 3 || options.length === 3 || baseline === 3,
  );
  const [token] = useState(key);
  const id = draft?.id ?? token;
  const r: Rules = draft?.rules ??
    initial ?? {
      baseline,
      candidates: defaults,
      goal: "BATCH",
      repeats: 3,
      deadlineSeconds: exp.spec.deadlineSeconds,
      timeoutSeconds: 600,
      totalSeconds: 3600,
      maxRounds: defaults.length * 3 + 2,
      thresholdPercent: 5,
    };
  const editing = draft?.editing ?? {};
  const budget = draft
    ? draft.budget
    : initial && initial.maxRounds < count(initial)
      ? initial.maxRounds
      : undefined;
  function change(delta: Partial<Rules>, fields = { ...editing }) {
    const next = { ...r, ...delta };
    let maximum = delta.maxRounds ?? budget;
    if (count(next) !== count(r)) {
      next.maxRounds = Math.min(count(next), maximum ?? count(next));
      const entered = Number(fields.maxRounds);
      if (Number.isInteger(entered) && entered >= 1 && entered <= count(next)) {
        next.maxRounds = entered;
        maximum = entered;
        delete fields.maxRounds;
      }
    }
    onDraft({
      revision,
      source,
      id: key(),
      rules: next,
      editing: fields,
      budget: maximum,
    });
  }
  function number(
    field: Exclude<keyof Rules, "candidates" | "baseline" | "goal">,
    title: string,
    max: number,
    min = 1,
  ) {
    return (
      <label>
        {title}
        <input
          name={field}
          required={field !== "deadlineSeconds"}
          type="number"
          min={min}
          max={max}
          value={editing[field] ?? r[field] ?? ""}
          placeholder={l("不限", "Optional")}
          onChange={(e) => {
            const input = e.currentTarget;
            const fields = { ...editing };
            if (!input.validity.valid) {
              fields[field] = input.value;
              change({}, fields);
            } else {
              delete fields[field];
              change(
                {
                  [field]: input.value === "" ? null : input.valueAsNumber,
                },
                fields,
              );
            }
          }}
        />
      </label>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (r.candidates.length >= 2 && !Object.keys(editing).length)
          save(r, id);
      }}
    >
      <fieldset disabled={busy}>
        <div className="optimizer-options">
          <label>
            {l("优先优化", "Minimize")}
            <GlassSelect<Rules["goal"]>
              value={r.goal}
              onChange={(goal) => change({ goal })}
              options={[
                { value: "BATCH", label: l("整批用时", "Batch duration") },
                {
                  value: "CRITICAL",
                  label: l("关键作业完成时间", "Critical delivery"),
                },
              ]}
            />
          </label>
          <label>
            {l("基线并发数", "Baseline concurrency")}
            <GlassSelect
              disabled={!!version}
              value={r.baseline}
              onChange={(n) =>
                change({
                  baseline: n,
                  candidates: [...new Set([...r.candidates, n])].sort(),
                })
              }
              options={options.map((n) => ({ value: n, label: String(n) }))}
            />
          </label>
          <div>
            <span>{l("候选并发数", "Job limits")}</span>
            <div className="exp-choices">
              {options.map((n) => (
                <label key={n}>
                  <input
                    type="checkbox"
                    checked={r.candidates.includes(n)}
                    disabled={n === r.baseline}
                    onChange={(e) =>
                      change({
                        candidates: e.target.checked
                          ? [...r.candidates, n].sort()
                          : r.candidates.filter((x) => x !== n),
                      })
                    }
                  />
                  {n}
                </label>
              ))}
            </div>
          </div>
          {number("repeats", l("每个并发数的测试轮数", "Runs per limit"), 5, 2)}
          {number(
            "deadlineSeconds",
            l("关键作业完成时限（秒）", "Critical deadline (s)"),
            86400,
          )}
          {number(
            "timeoutSeconds",
            l("单轮超时（秒）", "Round timeout (s)"),
            86400,
          )}
          {number(
            "totalSeconds",
            l("总时长上限（秒）", "Total budget (s)"),
            604800,
          )}
          {number("maxRounds", l("最多执行轮数", "Maximum rounds"), count(r))}
          {number(
            "thresholdPercent",
            l("最低提速要求（%）", "Gain threshold (%)"),
            50,
            0,
          )}
        </div>
        <p>
          {l(
            "基线是用于比较的并发数。每轮从首次提交起计时，包含输入检查、集群等待和结果核验。等待环境稳定只计入总预算。系统交替测试各个并发数，按耗时中位数排序，差距小于或等于门槛时选较低并发，最后分别复测基线和候选方案。",
            "Time from first submission includes input checks, cluster waits and verification. Stability checks count only towards the total budget. Rotate limits and rank by median. Prefer lower concurrency within the threshold, then retest baseline and candidate.",
          )}
        </p>
        {r.candidates.length < 2 && (
          <p role="alert">
            {l(
              "至少再选一个并发数，才能与基线比较。",
              "Select another limit to compare with the baseline.",
            )}
          </p>
        )}
        {r.maxRounds < count(r) && (
          <p role="alert">
            {l("完整搜索与复测需", "Full search and retest need")} {count(r)}{" "}
            {l(
              "轮。当前预算只能收集数据，不能采用建议。",
              "rounds. This budget allows observations only.",
            )}
          </p>
        )}
        <div className="optimizer-line">
          {Object.keys(editing).length ? (
            <span>
              {l(
                "请补全有效参数后核对预算。",
                "Complete the fields to review the budget.",
              )}
            </span>
          ) : (
            <Budget rules={r} exp={exp} />
          )}
          <button className="primary" disabled={r.candidates.length < 2}>
            {l("预览优化方案", "Review plan")} <ArrowUpRight size={16} />
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function exportResult(x: Result) {
  const { rules: r, replay } = x.search.draft;
  const v = x.verdict;
  // Keep the export contract narrow even if the API gains identifying fields.
  const file = {
    schema: "yarnpilot.optimization.v1",
    rules: {
      candidates: r.candidates,
      baseline: r.baseline,
      goal: r.goal,
      repeats: r.repeats,
      deadlineSeconds: r.deadlineSeconds,
      timeoutSeconds: r.timeoutSeconds,
      totalSeconds: r.totalSeconds,
      maxRounds: r.maxRounds,
      thresholdPercent: r.thresholdPercent,
    },
    replay,
    state: x.search.state,
    issue: x.search.issue,
    environment: x.environment?.rounds.map(s => ({
      stable: s.streak, required: s.policy.samples, issue: s.interference || s.reason,
      waitMs: s.admitted ? Date.parse(s.admitted) - Date.parse(s.since) : null,
      runtimeChecks: s.checks,
    })) ?? null,
    candidates: x.candidates.map(
      ({ limit, count, elapsedMs, criticalMs, issue }) => ({
        limit,
        count,
        elapsedMs,
        criticalMs,
        issue,
      }),
    ),
    verdict: v && {
      reason: v.reason,
      winner: v.winner,
      gain: v.gain,
      retestGain: v.retestGain,
    },
    trials: x.search.trials.map(
      ({
        phase,
        limit,
        started,
        ended,
        elapsedMs,
        criticalMs,
        load,
        issue,
      }) => ({
        phase,
        limit,
        started,
        ended,
        elapsedMs,
        criticalMs,
        load: load && {
          at: load.at,
          running: load.running,
          pending: load.pending,
          allocatedMB: load.allocatedMB,
          vcores: load.vcores,
          activeNodes: load.activeNodes,
          reason: load.reason,
        },
        issue,
      }),
    ),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "YarnPilot-optimization.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function RecordedUsage({ result }: { result: Result }) {
  const runs = result.runs.flat().filter((run) => run.id);
  const apps = new Set(runs.flatMap((run) => run.apps));
  return (
    <div className="optimizer-budget">
      <span>
        {l("已结束", "Finished")}{" "}
        <strong>
          {result.search.trials.filter((trial) => trial.ended).length}
        </strong>{" "}
        {l("轮", "rounds")}
      </span>
      <span>
        {l("已记录", "Recorded")} <strong>{runs.length}</strong>{" "}
        {l("次作业", "jobs")}
      </span>
      <span>
        <strong>{apps.size}</strong> {l("个关联 YARN 应用", "linked YARN apps")}
      </span>
    </div>
  );
}

function Results({ x, exp }: { x: Result; exp: Experiment }) {
  const { search: s, candidates, verdict: v, runs } = x;
  const r = s.draft.rules;
  const primary = (c: Measurement) =>
    r.goal === "CRITICAL" ? c.criticalMs : c.elapsedMs;
  const max = Math.max(1, ...candidates.map((c) => primary(c) ?? 0));
  const eligible = candidates.filter((c) => !c.issue && primary(c) !== null);
  const base = eligible.find((c) => c.limit === r.baseline);
  const fastest = Math.min(...eligible.map((c) => primary(c)!));
  return (
    <>
      {v && (
        <div className="optimizer-verdict" data-win={!!v.winner}>
          <ChartNoAxesCombined size={26} />
          <div>
            <b>
              {v.winner
                ? l("推荐并发数 ", "Recommended limit ") + v.winner + " · "
                : ""}
              {label(v.reason)}
            </b>
            {v.reason === "KEEP_BASELINE" && base && fastest > 0 && (
              <p>
                {primary(base) === fastest
                  ? l(
                      "基线的耗时中位数已经是所有合格方案中最短的。",
                      "The baseline ties or beats every eligible median.",
                    )
                  : l(
                      `基线比最快的合格方案慢 ${((primary(base)! / fastest - 1) * 100).toFixed(2)}%，在 ${r.thresholdPercent}% 范围内，优先保留较低并发。`,
                      `The baseline is ${((primary(base)! / fastest - 1) * 100).toFixed(2)}% slower than the fastest eligible median. Within ${r.thresholdPercent}%, the lower limit takes priority.`,
                    )}
              </p>
            )}
            {v.gain !== null && (
              <p>
                {l("耗时中位数降幅", "Median gain")} {gain(v.gain, r.thresholdPercent)} ·{" "}
                {l("复测耗时降幅", "Retest gain")} {gain(v.retestGain, r.thresholdPercent)}
              </p>
            )}
          </div>
        </div>
      )}
      {!!candidates.length && (
        <div className="optimizer-stats">
          {candidates.map((c) => (
            <div
              className="optimizer-metric"
              key={c.limit}
              data-win={v?.winner === c.limit}
            >
              <div className="optimizer-line">
                <b>
                  {l("并发", "Limit")} {c.limit}{" "}
                  {r.baseline === c.limit ? "· " + l("基线", "Baseline") : ""}
                </b>
                <span>
                  {c.count} / {r.repeats}
                </span>
              </div>
              <strong>{sec(primary(c))}</strong>
              <span>
                {" "}
                {r.goal === "CRITICAL"
                  ? l("关键作业完成时间中位数", "Critical median")
                  : l("整批中位数", "Batch median")}
              </span>
              <div className="optimizer-bar">
                <i style={{ width: ((primary(c) ?? 0) / max) * 100 + "%" }} />
              </div>
              <div className="optimizer-line">
                <span>
                  {r.goal === "CRITICAL"
                    ? l("整批用时", "Batch") + " " + sec(c.elapsedMs)
                    : l("关键作业完成时间", "Critical") +
                      " " +
                      sec(c.criticalMs)}
                </span>
                <b>
                  {s.ended && c.issue === "PENDING"
                    ? l("数据不足", "Incomplete")
                    : c.issue
                      ? label(c.issue)
                      : l("合格", "Eligible")}
                </b>
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="optimizer-line">
        <h3>
          {l("逐轮记录", "Round history")} ·{" "}
          {s.trials.filter((t) => t.ended).length} /{" "}
          {s.draft.replay ? 1 : r.maxRounds}
        </h3>
        {s.ended && (
          <button className="soft" onClick={() => exportResult(x)}>
            <Download size={15} />
            {l("导出脱敏结果", "Export redacted JSON")}
          </button>
        )}
      </div>
      {s.trials.map((row, i) => (
        <details className="optimizer-trial" key={i}>
          <summary>
            <span>
              {(i + 1).toString().padStart(2, "0")}　{label(row.phase)}
            </span>
            <span>
              {l("并发", "Limit")} {row.limit}
            </span>
            <span>
              {l("整批", "Batch")} {sec(row.elapsedMs)}
            </span>
            <span>
              {l("关键", "Critical")} {sec(row.criticalMs)}
            </span>
            <b>
              {row.issue
                ? label(row.issue)
                : row.ended
                  ? l("核验通过", "Verified")
                  : l("进行中", "Running")}
            </b>
          </summary>
          <p>
            {stamp(row.started)} · {l("起点负载", "Starting load")}{" "}
            {row.load?.running ?? "—"} {l("运行", "running")} /{" "}
            {row.load?.pending ?? "—"} {l("等待", "pending")} ·{" "}
            {row.load?.allocatedMB ?? "—"} MB · {row.load?.vcores ?? "—"} vCore
            · {row.load?.activeNodes ?? "—"} {l("个节点", "nodes")}
          </p>
          {runs[i].map((run, j) => (
            <p key={j}>
              {t(templates[exp.spec.tasks[j].template].label)} ·{" "}
              {run.id ? (
                <a className="more" href={"?run=" + run.id + "#runs"}>
                  {stateLabel(run.state)} ↗
                </a>
              ) : (
                l("未提交", "Not submitted")
              )}
              {run.apps.length > 0 && " · " + run.apps.join(" · ")}
            </p>
          ))}
        </details>
      ))}
    </>
  );
}

type Props = {
  experiment: Experiment;
  drafts: OptimizationDrafts;
  binding: Binding | null;
  blocked: boolean;
  open: (id: string) => void;
};
export function Optimizer({
  experiment: exp,
  binding,
  blocked,
  open,
  drafts,
}: Props) {
  const [history, setHistory] = useState<Page>();
  const [selected, select] = useState<string | undefined>(
    () => new URLSearchParams(location.search).get("optimization") ?? undefined,
  );
  const [copy, setCopy] = useState<Search>();
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [reload, setReload] = useState(0);
  const [confirm, ask] = useState<{
    action: "stop" | "adopt" | "restore";
    version?: Version;
  }>();
  const sequence = useRef(0);
  const pending = useRef(false);
  const list = history?.items ?? [],
    versions = history?.versions ?? [];
  const latest = versions.at(-1),
    revision = versions.length;
  const stored = drafts.get(exp.id);
  const draft = stored?.revision === revision ? stored : undefined;
  const source =
    copy ?? list.find((row) => row.search.id === draft?.source)?.search;
  useEffect(() => {
    if (history && stored && stored.revision !== revision) {
      drafts.clear(exp.id, stored.id);
      setError(problem(Error("POLICY_CHANGED")));
      setDiscard(false);
    }
  }, [!!history, revision, stored?.revision]);
  const running = list.find((row) => row.search.started && !row.search.ended);
  const current =
    selected === undefined
      ? (running ?? (draft ? undefined : list[0]))
      : list.find((row) => row.search.id === selected);
  const s = current?.search;
  const active = history?.activeExperiment;
  const locked = busy || offline || blocked || !!active;
  const different =
    !binding ||
    exp.checked !== binding.checked ||
    exp.cluster !== binding.cluster;
  const eligible = exp.state === "SUCCEEDED" && exp.comparable !== false && !different;
  const endpoint = path + "?experiment=" + exp.id;
  const confirmation = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ask(undefined);
  }, [s?.id, s?.state, revision]);
  useEffect(() => {
    if (!history) return;
    if (selected === undefined) select(s?.id ?? "");
    if (!s || location.hash !== "#experiments") return;
    const url = new URL(location.href);
    url.searchParams.set("experiment", exp.id);
    url.searchParams.set("optimization", s.id);
    window.history.replaceState(window.history.state, "", url);
  }, [s?.id, !!history, exp.id]);
  useEffect(() => {
    if (confirm) confirmation.current?.querySelector("button")?.focus();
  }, [confirm]);
  function choose(id: string, source?: Search) {
    setDiscard(false);
    setCopy(source);
    select(id);
    if (!id && location.hash === "#experiments") {
      const url = new URL(location.href);
      url.searchParams.delete("optimization");
      window.history.replaceState(window.history.state, "", url);
    }
    ask(undefined);
    setError("");
  }
  useEffect(() => {
    let gone = false,
      timer = 0;
    async function poll() {
      if (gone) return;
      const n = sequence.current;
      try {
        if (pending.current) return;
        const next = await api<Page>(endpoint);
        if (!gone && sequence.current === n) {
          setHistory(next);
          setOffline(false);
        }
      } catch {
        if (!gone && sequence.current === n) setOffline(true);
      } finally {
        if (!gone) timer = window.setTimeout(poll, active ? 1800 : 8000);
      }
    }
    void poll();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [endpoint, active, reload]);
  async function submit(fn: () => Promise<Result | Pick<Page, "versions">>) {
    if (pending.current) return;
    pending.current = true;
    sequence.current++;
    setError("");
    ask(undefined);
    setBusy(true);
    try {
      const response = await fn();
      // A failed history refresh must never undo an acknowledged start or adoption.
      setHistory((prev) => {
        if (!prev) return prev;
        if (!("search" in response))
          return { ...prev, versions: response.versions };
        const updated = response.search;
        const items = prev.items.some((x) => x.search.id === updated.id)
          ? prev.items.map((x) => (x.search.id === updated.id ? response : x))
          : [response, ...prev.items];
        const activeExperiment =
          updated.started && !updated.ended
            ? exp.id
            : prev.activeExperiment === exp.id && updated.ended
              ? null
              : prev.activeExperiment;
        return { ...prev, items, activeExperiment };
      });
      if ("search" in response) choose(response.search.id);
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
      setReload((n) => n + 1);
    }
  }
  function review(rules: Rules, id: string, replay: number | null = null) {
    if (!binding || !eligible) return;
    void submit(async () => {
      const result = await api<Result>(
        path,
        "POST",
        { experiment: exp.id, rules, revision, replay },
        binding,
        id,
      );
      if (!replay) drafts.clear(exp.id, id);
      return result;
    });
  }
  function action(
    name: "start" | "stop" | "adopt" | "restore",
    version?: Version,
  ) {
    if (!s || !eligible) return;
    void submit(() =>
      name === "start" || name === "stop"
        ? api<Result>(path + "/" + s.id + "/" + name, "POST")
        : api<Pick<Page, "versions">>(
            path + "/" + (version?.search ?? s.id) + "/versions",
            "POST",
            { revision, restore: version?.number ?? null },
          ),
    );
  }
  const r = s?.draft.rules;
  const replay = s?.draft.replay;
  const stale = revision !== s?.draft.revision;
  const winner = current?.verdict?.winner;
  const confirmationUI = r && confirm && (
    <div ref={confirmation} className="optimizer-summary" role="group">
      <p>
        {confirm.action === "stop"
          ? l(
              "停止后不再开始新一轮，并请求取消本轮未结束的作业。确认停止优化？",
              "Freeze submissions and cancel running jobs?",
            )
          : l(
              "仅更新本实验的并发方案。原版可恢复，不提交作业。",
              "Change only this experiment’s policy. Reversible, no jobs submitted.",
            ) +
            " ×" +
            (latest?.limit ?? r.baseline) +
            " → ×" +
            (confirm.version?.limit ?? winner)}
      </p>
      <button className="soft" onClick={() => ask(undefined)}>
        {l("取消", "Cancel")}
      </button>{" "}
      <button
        className="primary"
        disabled={busy || (confirm.action !== "stop" && locked)}
        onClick={() => action(confirm.action, confirm.version)}
      >
        {confirm.action === "stop"
          ? l("确认停止", "Confirm stop")
          : confirm.action === "restore"
            ? l("确认恢复", "Confirm restore")
            : l("确认采用", "Confirm adoption")}
      </button>
    </div>
  );
  return (
    <div className="optimizer" aria-busy={busy}>
      <div className="optimizer-line">
        <h2>
          <SlidersHorizontal size={21} />{" "}
          {l("自动并发优化", "Concurrency optimizer")}
        </h2>
        <div className="plan-actions">
          {!!list.length && (
            <GlassSelect
              aria-label={l("优化历史", "Optimization history")}
              value={s?.id ?? ""}
              disabled={busy}
              onChange={(id) => choose(id)}
              placeholder={l("新方案", "New plan")}
              options={list.map(({ search: z }) => ({
                value: z.id,
                label:
                  stamp(z.created) +
                  " · " +
                  (z.draft.replay ? "v" + z.draft.replay + " · " : "") +
                  label(z.state),
              }))}
            />
          )}
          {s && eligible && !active && !blocked && (
            <button className="soft" disabled={busy} onClick={() => choose("")}>
              {draft
                ? l("继续编辑草稿", "Resume draft")
                : l("新建优化", "New search")}
            </button>
          )}
        </div>
      </div>
      <p>
        {exp.spec.name}　·　{l("关键作业", "Critical job")}{" "}
        {t(templates[exp.spec.critical].label)}　·　{l("队列", "Queue")}{" "}
        {exp.spec.queue}{" "}
        {latest && (
          <>
            　·　{l("当前方案", "Active policy")} v{latest.number} ×
            {latest.limit}
          </>
        )}
      </p>
      {!binding ? null : different ? (
        <p role="status">
          {l(
            "当前作业客户端与实验记录不匹配。可按此方案新建实验，核对输入并运行成功后再优化。",
            "This client does not match the original run. Copy the plan, check its inputs and run it successfully before optimizing.",
          )}
        </p>
      ) : (
        !eligible && <p role="alert">{exp.comparable === false && exp.ended ?
          l("本次实验未通过可比性检查。请查看性能分析，按原计划重新实验。", "This experiment is not comparable. Check the analysis and run a new pair.") :
          problem(Error("NEED_VERIFIED"))}</p>
      )}
      {offline && (
        <p role="alert">
          {l(
            "读取失败，正在重试。请核对当前状态。",
            "Refresh failed. Retrying, check status before acting.",
          )}
        </p>
      )}
      {active && (active !== exp.id || (running && running !== current)) && (
        <button
          className="more"
          disabled={busy}
          onClick={() => {
            if (active !== exp.id) open(active);
            else if (running) choose(running.search.id);
          }}
        >
          <Activity size={16} />
          {l("查看运行中的优化", "View active search")}
        </button>
      )}
      {binding && blocked && (
        <p>
          {l("请等待当前实验结束后再启动。", "Wait for the active experiment.")}
        </p>
      )}
      {!history ? (
        <p>{l("正在读取…", "Loading…")}</p>
      ) : !s && selected ? (
        <p role="alert">
          {l(
            "当前实验中找不到这条优化记录。",
            "Search not found for this experiment.",
          )}{" "}
          <button
            className="more"
            onClick={() => choose(list[0]?.search.id ?? "")}
          >
            {l("返回", "Back")}
          </button>
        </p>
      ) : !s && eligible ? (
        <>
          {source && (
            <div className="optimizer-line">
              <small>
                {source.draft.revision === revision
                  ? l(
                      "修改后重新预览，原方案保留在优化历史中。",
                      "Review the changes as a new plan. The original stays in history.",
                    )
                  : l(
                      "方案版本已更新，已恢复当前基线的默认参数。",
                      "The policy changed. Current defaults have been restored.",
                    )}
              </small>
              <button
                className="more"
                disabled={busy}
                onClick={() => choose(source.id)}
              >
                {l("返回原方案", "Back to original")}
              </button>
            </div>
          )}
          <Form
            key={revision}
            exp={exp}
            version={latest}
            source={source?.id}
            draft={draft}
            onDraft={(value) => {
              setDiscard(false);
              drafts.save(exp.id, value);
            }}
            revision={revision}
            initial={
              source?.draft.revision === revision
                ? source.draft.rules
                : undefined
            }
            save={review}
            busy={locked}
          />
          {draft && (
            <div className="optimizer-line draft-note">
              <small>
                {discard
                  ? l(
                      "放弃当前参数，恢复初始值？",
                      "Discard edits and restore the initial settings?",
                    )
                  : l(
                      "切换页面会保留参数，刷新浏览器后清除。",
                      "Unsaved parameters are kept until you reload.",
                    )}
              </small>
              <div className="plan-actions">
                <button
                  className="more"
                  disabled={busy}
                  onClick={() => setDiscard(!discard)}
                >
                  {discard
                    ? l("继续编辑", "Keep editing")
                    : l("放弃参数草稿", "Discard changes")}
                </button>
                {discard && (
                  <button
                    className="more remove"
                    disabled={busy}
                    onClick={() => {
                      setCopy(source);
                      drafts.clear(exp.id, draft.id);
                      setDiscard(false);
                    }}
                  >
                    {l("确认放弃", "Confirm discard")}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      ) : !s && !binding ? (
        <p>
          {l(
            "此实验暂无优化记录。",
            "No optimization history for this experiment.",
          )}
        </p>
      ) : null}
      {s && r && current && (
        <>
          <EnvironmentStatus environment={current.environment} started={s.started} ended={s.ended} optimization />
          <div className="optimizer-summary">
            <div className="optimizer-line">
              <b>
                {label(s.state)}　·　
                {replay
                  ? l("复跑方案", "Replay") +
                    " v" +
                    replay +
                    " ×" +
                    versions[replay - 1]?.limit
                  : (r.goal === "BATCH"
                      ? l("整批用时", "Batch duration")
                      : l("关键作业完成时间", "Critical delivery")) +
                    " · " +
                    l("基线", "Baseline") +
                    " ×" +
                    r.baseline}
              </b>
              {s.started && (
                <small>
                  {stamp(s.started)} {s.ended && " → " + stamp(s.ended)}
                </small>
              )}
            </div>
            {s.started && !s.ended && (
              <div className="search-progress">
                <b>
                  {l("已结束 ", "Finished ")}
                  {s.trials.filter((trial) => trial.ended).length} /{" "}
                  {replay ? 1 : r.maxRounds} {l("轮", "rounds")}
                </b>
                {s.trials
                  .filter((trial) => !trial.ended)
                  .map((trial) => (
                    <span key={trial.started}>
                      {label(trial.phase)}
                      {" · "}
                      {l("并发 ", "Limit ")}
                      {trial.limit}
                    </span>
                  ))}
              </div>
            )}
            {s.ended ? (
              <RecordedUsage result={current} />
            ) : (
              <Budget rules={r} exp={exp} replay={replay} />
            )}
            <p>
              {!replay && (
                <>
                  {l("并发数", "Limits")} {r.candidates.join(" / ")} ·{" "}
                  {l("每个并发数测试轮数", "Runs each")} {r.repeats} ·{" "}
                  {l("最低提速要求", "Threshold")} {r.thresholdPercent}% ·{" "}
                </>
              )}
              {l("单轮超时", "Round timeout")} {r.timeoutSeconds}s ·{" "}
              {l("关键作业时限", "Deadline")}{" "}
              {r.deadlineSeconds ? r.deadlineSeconds + "s" : l("不限", "None")}
            </p>
            {s.issue && s.issue !== s.state && (
              <p role="alert">{label(s.issue)}</p>
            )}
            {!eligible ? null : !s.started ? (
              <>
                {!replay && r.maxRounds < count(r) && (
                  <p role="alert">
                    {l(
                      "预算不足以完成独立复测，本次仅收集数据。",
                      "Insufficient retest budget. Observations only.",
                    )}
                  </p>
                )}
                <p>
                  {l(
                    "将使用已核验的实验输入和队列，真实提交到以下集群。",
                    "Uses verified inputs and queue. Real jobs will run on this cluster.",
                  )}
                </p>
                <p>
                  {exp.cluster} · {exp.mode} · {exp.actor} · {exp.root}
                </p>
                {exp.rounds[0].tasks.map((task) => (
                  <p key={task.template}>
                    {t(templates[task.template].label)}　{task.file} · <code>{task.sha.slice(0, 12)}</code>
                  </p>
                ))}
                {stale && <p>{problem(Error("POLICY_CHANGED"))}</p>}
                <div className="plan-actions">
                  {!replay && !stale && eligible && !draft && (
                    <button
                      className="soft"
                      disabled={locked}
                      onClick={() => choose("", s)}
                    >
                      {l("修改参数", "Edit parameters")}
                    </button>
                  )}
                  <button
                    className="primary"
                    disabled={locked || !eligible || stale}
                    onClick={() => action("start")}
                  >
                    <Play size={15} />
                    {replay
                      ? l("确认复跑", "Confirm replay")
                      : l("确认启动优化", "Start search")}
                  </button>
                </div>
              </>
            ) : (
              !s.ended &&
              s.state !== "STOPPING" &&
              (confirm?.action === "stop" ? (
                confirmationUI
              ) : (
                <button
                  className="soft"
                  disabled={busy}
                  onClick={() => ask({ action: "stop" })}
                >
                  <CircleStop size={15} />
                  {l("停止优化", "Stop search")}
                </button>
              ))
            )}
          </div>
          {s.started && <Results key={s.id} exp={exp} x={current} />}
          {winner && !stale && eligible && (
            <button
              className="primary"
              disabled={locked}
              onClick={() => ask({ action: "adopt" })}
            >
              <Check size={16} />
              {l("采用建议", "Adopt recommendation")}
            </button>
          )}
          {!!versions.length && (
            <div className="optimizer-policies">
              <h3>
                <History size={17} /> {l("方案版本", "Policy history")}
              </h3>
              {[...versions].reverse().map((v) => (
                <div key={v.number} className="optimizer-line">
                  <span>
                    v{v.number} · {l("并发", "Limit")} {v.limit}{" "}
                    {v.number === revision ? l(" · 当前", " · Current") : ""}{" "}
                    {v.restoredFrom ? "← v" + v.restoredFrom : ""}
                  </span>
                  <div className="plan-actions">
                    <button
                      className="more"
                      disabled={busy}
                      onClick={() => choose(v.search)}
                    >
                      {l("查看依据", "Evidence")}
                    </button>
                    {eligible && (
                      <>
                        <button
                          className="soft"
                          disabled={locked || !eligible}
                          onClick={() =>
                            review(
                              list.find((x) => x.search.id === v.search)!.search
                                .draft.rules,
                              key(),
                              v.number,
                            )
                          }
                        >
                          {l("预览复跑", "Review replay")}
                        </button>
                        {v.number !== revision && (
                          <button
                            className="soft"
                            disabled={locked || !eligible}
                            onClick={() =>
                              ask({ action: "restore", version: v })
                            }
                          >
                            <RotateCcw size={14} />
                            {l("恢复", "Restore")}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
          {eligible && confirm?.action !== "stop" && confirmationUI}
        </>
      )}
      {busy && (
        <p role="status">
          {l("正在核对设置和输入…", "Checking configuration and inputs…")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
