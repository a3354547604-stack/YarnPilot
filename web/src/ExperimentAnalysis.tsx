import { CheckDetails, Facts } from "./ExperimentChecks";
import { OverlapNote } from "./Experiments";
import { EnvironmentStatus, envReason } from "./Environment";
import { ChoiceTrack } from "./ChoiceTrack";
import { ExperimentArchiveLink } from "./HBasePanel";
import { useState, useEffect } from "react";
import {
  ArrowUpRight,
  ShieldCheck,
  CircleAlert,
  History,
  Star,
} from "lucide-react";
import type { Experiment } from "./Experiments";
import { templates, type Template } from "./templates";
import { t } from "./locale";
import { api, problem, say as l } from "./work";
import { stateLabel } from "./LiveJobs";
import { roundId, LoadTable } from "./ExperimentGroups";
import { reason } from "./ResourceTrace";
import "./analysis.css";
import { shortId } from "./reportExport";
import { ReportTools } from "./ReportTools";

type Time = { value: number | null; reason: string };
type Metric = "duration" | "waitBeforeSubmit" | "delivery";
type Pair = { serial: Time; parallel: Time; savedMs: number | null };
type Observation = {
  ref: string;
  times: Record<Metric, Time>;
  state: string;
  issue: string;
  outputRows: number;
  breakdown?: { yarnMs: number | null; outsideMs: number | null } | null;
};
type Job = Record<Metric, Pair> & {
  template: Template;
  critical: boolean;
  sha: string;
  rows: number;
  version: number;
  observations: Observation[];
};
type Peak = {
  memoryMB: number | null;
  vcores: number | null;
  memoryPoints: number;
  corePoints: number;
  reasons: string[];
};
type RoundResult = {
  index: number;
  total: Time;
  critical: Time;
  onTime: boolean | null;
  resources: {
    periodMs: number;
    points: number;
    truncated: boolean;
    gaps: number;
    cluster: Peak;
    queue: Peak;
  };
};
type Evidence = {
  ref: string;
  round: number;
  runId: string | null;
  applications: string[];
  submittedMs: number | null;
  endedMs: number | null;
};
export type Report = {
  experiment: string;
  formula: string;
  source: string;
  missingMetrics: string[];
  checks?: {inputs: number; outputs: number; amBlockedRounds: number[]};
  validation: {
    comparable: boolean;
    grade?: string;
    complete?: boolean;
    verified: number;
    planned: number;
    reasons: string[];
  };
  summary: {
    total: Pair;
    critical: Pair;
    speedup: number | null;
    reduction: number | null;
  };
  rounds: RoundResult[];
  perJob: Job[];
  evidenceRefs: Evidence[];
};

const seconds = (ms: number) =>
  (ms / 1000).toFixed(Number.isInteger(ms) ? 3 : 4) + " s";
const time = (x: Time) => (x.value == null ? "—" : seconds(x.value));
const name = (job: Job) => t(templates[job.template].label);
function issue(key: string) {
  if (envReason(key)) return envReason(key);
  const messages: Record<string, [string, string]> = {
    NOT_SUBMITTED: ["未提交", "Not submitted"],
    RUN_MISMATCH: ["运行关联异常", "Run mismatch"],
    INPUT_CHANGED: ["输入文件不符", "Input mismatch"],
    INPUT_UNVERIFIED: ["无法核实输入", "Input not verified"],
    INPUT_MISSING: ["输入文件缺失", "Input unavailable"],
    COUNTER_MISMATCH: ["作业计数与输入不符", "Counter mismatch"],
    MISSING_APP: ["应用记录不足", "Missing application"],
    APP_MISMATCH: ["应用关联或终态异常", "Application mismatch"],
    OUTPUT_MISMATCH: ["输出与基准不符", "Output mismatch"],
    INVALID_TIME: ["时间记录异常", "Invalid timing"],
    NOT_STARTED: ["轮次未开始", "Round not started"],
  };
  return messages[key] ? l(...messages[key]) : stateLabel(key);
}
function pick(summary: Pair, values: Time[], group: number): Pair {
  if (group < 0) return summary;
  const serial = values[group * 2],
    parallel = values[group * 2 + 1];
  return {
    serial,
    parallel,
    savedMs:
      serial.value != null && parallel.value != null
        ? serial.value - parallel.value
        : null,
  };
}
function metric(job: Job, key: Metric, group: number) {
  return pick(
    job[key],
    job.observations.map((x) => x.times[key]),
    group,
  );
}
function change(ms: number, delivery = false) {
  if (!ms) return l("持平", "Unchanged");
  const word = delivery
    ? ms > 0
      ? l("提前", "Earlier by")
      : l("推迟", "Later by")
    : ms > 0
      ? l("缩短", "Shorter by")
      : l("增加", "Longer by");
  return word + " " + seconds(Math.abs(ms));
}
function Rail({
  value,
  max,
  b = false,
}: {
  value: number;
  max: number;
  b?: boolean;
}) {
  return (
    <div className={"an-rail" + (b ? " parallel" : "")} aria-hidden="true">
      <i style={{ width: (max ? (100 * value) / max : 0) + "%" }} />
    </div>
  );
}
function Overview({
  data,
  item,
  group,
}: {
  data: Report;
  item: Experiment;
  group: number;
}) {
  const total = pick(
    data.summary.total,
    data.rounds.map((x) => x.total),
    group,
  );
  const a = total.serial.value!,
    b = total.parallel.value!,
    delta = total.savedMs!;
  const rate = group < 0 ? data.summary.reduction! : 1 - b / a;
  const ratio = group < 0 ? data.summary.speedup! : a / b;
  const job = data.perJob.find((x) => x.critical)!;
  const { deadlineSeconds: deadline } = item.spec;
  const wait = metric(job, "waitBeforeSubmit", group);
  const duration = metric(job, "duration", group);
  const delivery = pick(
    data.summary.critical,
    data.rounds.map((x) => x.critical),
    group,
  );
  const aggregate = group < 0;
  const rows = ["serial", "parallel"] as const;
  const max = Math.max(a, b);
  const label =
    delta === 0
      ? l("两种策略整批耗时相同", "Equal batch times")
      : delta > 0
        ? l("并发组整批提前", "Batch finished earlier by")
        : l("并发组整批推迟", "Batch finished later by");
  return (
    <div className="an-hero">
      <section className="an-total">
        <div className="an-headline">
          {label} {!!delta && <strong>{seconds(Math.abs(delta))}</strong>}
        </div>
        <div className="an-badges">
          <span>
            {l("加速比", "Speedup")} {ratio.toFixed(3)}×
          </span>
          <span>
            {rate < 0 ? l("耗时增加", "Time added") : l("耗时减少", "Time saved")} {(Math.abs(rate) * 100).toFixed(2)}%
          </span>
        </div>
        {rows.map((k, i) => (
          <div className="an-barrow" key={k}>
            <b>{i ? l("B 并发", "B Parallel") : l("A 串行", "A Serial")}</b>
            <Rail value={total[k].value!} max={max} b={!!i} />
            <b>{time(total[k])}</b>
          </div>
        ))}
      </section>
      <section>
        <div className="an-row">
          <h3>
            {name(job)} · {l("关键作业完成时间", "Critical delivery")}
          </h3>
          {deadline != null && (
            <small>
              {l("时限", "Deadline")} {deadline} s
            </small>
          )}
        </div>
        <div className={"an-equation" + (deadline == null ? " no-limit" : "")}>
          <span />
          <span>{l("提交前等待", "Before submit")}</span>
          <span>{l("作业用时", "Run time")}</span>
          <span>{l("从轮次开始到完成", "Delivery")}</span>
          {deadline != null && <span>{l("达标", "On time")}</span>}
          {rows.map((k, i) => {
            const current = delivery[k].value!;
            const count = data.rounds.filter(
              (r, index) => index % 2 === i && r.onTime,
            ).length;
            return (
              <div className="an-eqrow" key={k}>
                <b>{i ? "B" : "A"}</b>
                <span>{time(wait[k])}</span>
                <span>
                  {!aggregate && <em>+</em>}
                  {time(duration[k])}
                </span>
                <b>
                  {!aggregate && <em>=</em>}
                  {time(delivery[k])}
                </b>
                {deadline != null &&
                  (aggregate ? (
                    <b>
                      {count}/{item.spec.repeats}
                    </b>
                  ) : (
                    <b
                      className={
                        current <= deadline * 1000 ? "an-gain" : "exp-late"
                      }
                    >
                      {current <= deadline * 1000
                        ? l("按时", "Yes")
                        : l("超时", "No")}
                    </b>
                  ))}
              </div>
            );
          })}
        </div>
        <p>
          {aggregate
            ? l(
                "各列独立取中位数，不能直接相加。选择单组可查看计算过程。",
                "Each median is independent. Select a pair to see the calculation.",
              )
            : l("并发时等待", "In B, wait time was ") +
              change(wait.savedMs!).toLowerCase() +
              l("，作业用时", ", run time was ") +
              change(duration.savedMs!).toLowerCase() +
              l("，完成时间", " and delivery was ") +
              change(delivery.savedMs!, true).toLowerCase() +
              l("。", ".")}
        </p>
      </section>
    </div>
  );
}

function Jobs({ data, group }: { data: Report; group: number }) {
  const [key, setKey] = useState<Metric>("duration");
  const labels: Record<Metric, string> = {
    duration: l("作业用时", "Run time"),
    waitBeforeSubmit: l("提交前等待", "Before submit"),
    delivery: l("轮内总耗时", "Delivery"),
  };
  const explanation = {
    duration: l(
      "从平台提交到运行结束，包含集群排队和结果核验。",
      "From platform submission to finish, including queueing and verification.",
    ),
    waitBeforeSubmit: l(
      "从本轮首项提交到本项提交，反映平台调度等待。YARN 排队发生在提交后。",
      "Offset from the first submission in the round. YARN queueing occurs after submission.",
    ),
    delivery: l(
      "从本轮首项提交到本项结束，等于该轮提交前等待加作业用时。",
      "Time since the first submission, including the wait and the run in this round.",
    ),
  };
  const pairs = data.perJob.map((job) => metric(job, key, group));
  const max = Math.max(
    ...pairs.flatMap((p) => [p.serial.value!, p.parallel.value!]),
  );
  const slower = pairs.filter((p) => p.savedMs! < 0).length;
  return (
    <section className="an-jobs">
      <div className="an-row">
        <h3>
          {l("逐项比较", "By job")}{" "}
          <small>
            ·{" "}
            {key === "duration"
              ? l(
                  slower + "/" + pairs.length + " 项并发时用时更长",
                  slower + "/" + pairs.length + " slower in parallel",
                )
              : labels[key]}
          </small>
        </h3>
        <ChoiceTrack
          className="analysis-switch"
          value={key}
          label={l("比较指标", "Comparison metric")}
        >
          {(Object.keys(labels) as Metric[]).map((k) => (
            <button key={k} aria-pressed={key === k} onClick={() => setKey(k)}>
              {labels[k]}
            </button>
          ))}
        </ChoiceTrack>
      </div>
      <div className="an-comparison">
        <div className="an-line">
          <span>{l("作业", "Job")}</span>
          <span>A · {l("串行", "Serial")}</span>
          <span>B · {l("并发", "Parallel")}</span>
          <span>{l("并发后变化", "Change in B")}</span>
        </div>
        {data.perJob.map((job, i) => {
          const p = pairs[i];
          return (
            <div key={job.template} className="an-line">
              <b>
                {name(job)}{" "}
                {job.critical && (
                  <Star
                    size={12}
                    fill="currentColor"
                    aria-label={l("关键作业", "Critical job")}
                  />
                )}
              </b>
              <span>
                {time(p.serial)}
                <Rail value={p.serial.value!} max={max} />
              </span>
              <span>
                {time(p.parallel)}
                <Rail value={p.parallel.value!} max={max} b />
              </span>
              <b
                className={
                  p.savedMs! > 0 ? "an-gain" : p.savedMs! < 0 ? "exp-late" : ""
                }
              >
                {change(p.savedMs!, key === "delivery")}
              </b>
            </div>
          );
        })}
      </div>
      <small>{explanation[key]}</small>
    </section>
  );
}
function PeakValue({ peak }: { peak: Peak }) {
  return (
    <td>
      {peak.memoryMB ?? "—"} <small>({peak.memoryPoints})</small> /{" "}
      {peak.vcores ?? "—"} <small>({peak.corePoints})</small>
    </td>
  );
}
function Resources({
  rounds,
  item,
  canReadArchive,
}: {
  rounds: RoundResult[];
  item: Experiment;
  canReadArchive: boolean;
}) {
  return (
    <section className="an-resources">
      <div className="an-row">
        <h3>{l("资源观测峰值", "Observed peaks")}</h3>
        {canReadArchive && (
          <ExperimentArchiveLink id={item.id} cluster={item.cluster} />
        )}
      </div>
      <div
        className="exp-load-grid"
        role="region"
        aria-label={l("每轮资源", "Resources by round")}
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th>{l("轮次", "Round")}</th>
              <th>{l("样本", "Samples")}</th>
              <th>{l("集群", "Cluster")} · MB / vCores</th>
              <th>{item.spec.queue} · MB / vCores</th>
              <th>{l("采样情况", "Coverage")}</th>
            </tr>
          </thead>
          <tbody>
            {rounds.map(({ index, resources: r }) => {
              const issues = [
                ...new Set(
                  [...r.cluster.reasons, ...r.queue.reasons].map(reason),
                ),
              ];
              if (r.truncated)
                issues.push(l("仅保留最近样本", "Latest samples only"));
              if (r.gaps) issues.push(l(r.gaps + " 处间断", r.gaps + " gaps"));
              return (
                <tr key={index}>
                  <td>{roundId(index)}</td>
                  <td>{r.points}</td>
                  <PeakValue peak={r.cluster} />
                  <PeakValue peak={r.queue} />
                  <td>{issues.join(" · ") || l("连续", "Continuous")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small>
        {l(
          "每 " +
            rounds[0].resources.periodMs / 1000 +
            " 秒采样。括号内为有效读数个数。内存与核数分别取最大值，包含同一范围内的其他作业。",
          "Sampled every " +
            rounds[0].resources.periodMs / 1000 +
            " s. Parentheses count valid readings. Independent peaks include other workloads.",
        )}
      </small>
      <LoadTable item={item} />
    </section>
  );
}
function EvidenceList({ data, group }: { data: Report; group: number }) {
  const refs = new Map(data.evidenceRefs.map((e) => [e.ref, e]));
  return (
    <details className="an-evidence" open={!data.validation.comparable}>
      <summary>
        {l("作业证据与输入文件", "Run evidence and input files")}
      </summary>
      {data.perJob.map((job) => (
        <article key={job.template}>
          <b>
            {name(job)} · {job.rows} {l("行", "rows")}
          </b>
          <small>
            SHA-256 <code>{job.sha}</code>
          </small>
          {job.observations.map((x, i) => {
            if (group >= 0 && Math.floor(i / 2) !== group) return null;
            const ref = refs.get(x.ref)!;
            return (
              <div key={x.ref} className="an-evidence-row">
                <b>
                  {roundId(i)} · {x.ref}
                </b>
                <div>
                  {ref.runId ? (
                    <a href={"?run=" + ref.runId + "#runs"}>
                      {l("查看作业", "Open run")}
                      <ArrowUpRight size={13} />
                    </a>
                  ) : (
                    stateLabel(x.state)
                  )}
                  {" · "}
                  {x.issue ? issue(x.issue) : l("已核对", "Verified")}{" "}
                  {ref.runId &&
                    " · " + x.outputRows + l(" 行输出", " output rows")}
                  <small>{ref.applications.join(" · ")}</small>
                </div>
                <div>
                  {l("等待", "Wait")} {time(x.times.waitBeforeSubmit)} ·{" "}
                  {l("用时", "Run")} {time(x.times.duration)} ·{" "}
                  {l("完成时间", "Delivery")} {time(x.times.delivery)}
                  {x.times.duration.reason &&
                    " · " + issue(x.times.duration.reason)}
                  {x.breakdown && (
                    <small>
                      YARN {x.breakdown.yarnMs == null ? "—" : seconds(x.breakdown.yarnMs)}
                      {" · "}{l("应用时段外", "Outside YARN")}{" "}
                      {x.breakdown.outsideMs == null ? "—" : seconds(x.breakdown.outsideMs)}
                    </small>
                  )}
                </div>
              </div>
            );
          })}
        </article>
      ))}
    </details>
  );
}

export function ExperimentAnalysis({
  item,
  history,
  replay,
  canReadArchive,
}: {
  item: Experiment;
  history: Experiment[];
  replay: () => void;
  canReadArchive: boolean;
}) {
  const [data, setData] = useState<Report>();
  const [group, setGroup] = useState(item.spec.repeats > 1 ? -1 : 0);
  const [error, setError] = useState<Error>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let disposed = false;
    setError(undefined);
    api<Report>("/experiments/" + item.id + "/report")
      .then((result) => {
        if (!disposed) setData(result);
      })
      .catch((e) => {
        if (!disposed)
          setError(e instanceof Error ? e : Error("REQUEST_FAILED"));
      });
    return () => {
      disposed = true;
    };
  }, [item.id, attempt]);
  if (error)
    return (
      <p role="alert">
        {problem(error)}{" "}
        <button className="soft" onClick={() => retry((x) => x + 1)}>
          {l("重试", "Retry")}
        </button>
      </p>
    );
  if (!data)
    return (
      <p role="status">{l("正在核对运行记录…", "Checking run records…")}</p>
    );
  const { comparable, verified, planned, reasons } = data.validation;
  const rounds = data.rounds.filter(
    (x) => !comparable || group < 0 || Math.floor(x.index / 2) === group,
  );
  const repeats = item.spec.repeats;
  return (
    <div className="analysis">
      <div className="an-row an-title">
        <h2>{item.spec.name}</h2>
        <div className={comparable ? "an-source" : "an-source exp-late"}>
          {comparable ? <ShieldCheck size={16} /> : <CircleAlert size={16} />}
          {l("真实历史", "Recorded runs")} · {l("已核对", "Verified")}{" "}
          {verified}/{planned}
        </div>
      </div>
      <ReportTools item={item} data={data} history={history}>
        <small>
          {l("队列", "Queue")} {item.spec.queue} ·{" "}
          {repeats}
          {l(" 组", repeats === 1 ? " pair" : " pairs")}
        </small>
      </ReportTools>
      <Facts item={item} data={data} />
      <OverlapNote item={item} />
      {comparable && repeats > 1 && (
        <ChoiceTrack
          className="analysis-switch"
          value={group}
          label={l("比较分组", "Comparison group")}
        >
          {Array.from({ length: repeats + 1 }, (_, n) => (
            <button
              key={n}
              aria-pressed={n === group + 1}
              onClick={() => setGroup(n - 1)}
            >
              {n ? l("第 " + n + " 组", "Pair " + n) : l("中位数", "Medians")}
            </button>
          ))}
        </ChoiceTrack>
      )}
      {comparable ? (
        <>
          <Overview data={data} item={item} group={group} />
          <div className="an-note">
            {group >= 0
              ? l(
                  "单组观测，仅反映本次运行。",
                  "A single pair describes only these runs. ",
                )
              : l(
                  "按策略分别取中位数。",
                  "Medians are calculated separately for each strategy. ",
                )}
            {item.loadComparison === "VARIED"
              ? l(
                  "各轮起点负载不同，无法单独确定并发的影响。",
                  "Starting loads differ. The effect of concurrency cannot be isolated.",
                )
              : item.loadComparison !== "MATCHED" &&
                l(
                  "缺少起点负载记录，无法单独确定并发的影响。",
                  "Starting loads are missing. The effect of concurrency cannot be isolated.",
                )}
          </div>
          <Jobs data={data} group={group} />
        </>
      ) : (
        <section className="an-unavailable">
          <h3>
            {l("证据不足，暂不比较", "Insufficient evidence for comparison")}
          </h3>
          <p>{reasons.map(issue).join(" · ")}</p>
          <small>
            {l(
              "仅列出已有记录。未完成的运行不参与收益计算。",
              "Only recorded observations are shown. No performance gain is calculated.",
            )}
          </small>
        </section>
      )}
      <EnvironmentStatus {...item} comparable={comparable}>
        <div>{l("实验编号","Experiment ID")} · {shortId(item.id)}</div>
        <CheckDetails item={item} data={data} />
      </EnvironmentStatus>
      <Resources rounds={rounds} item={item} canReadArchive={canReadArchive} />
      <EvidenceList data={data} group={comparable ? group : -1} />
      <button className="soft" onClick={replay}>
        <History size={15} />
        {l("回看时间轴与资源曲线", "Review timeline and resources")}
      </button>
    </div>
  );
}
