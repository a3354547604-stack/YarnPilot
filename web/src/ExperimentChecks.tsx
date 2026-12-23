import { useEffect, useRef, useState } from "react";
import { api, say as l } from "./work";
import { templates, type Template } from "./templates";
import { t } from "./locale";
import type { Experiment, Round } from "./Experiments";
import type { History } from "./resourceHistory";
import type { Report } from "./ExperimentAnalysis";

type Capacity = {
  queueMB: number | null; requestMB: number | null; slots: number | null;
  inputs: {template: Template; rows: number; skipped: number; units: number; cents: number}[];
};
const name = (id: Template) => t(templates[id].label);
export function useCapacity(id: string | null) {
  const [value, set] = useState<Capacity | null>();
  useEffect(() => {
    set(undefined);
    if (!id) return;
    let done = false;
    api<Capacity>("/experiments/" + id + "/capacity")
      .then(x => { if (!done) set(x); }, () => { if (!done) set(null); });
    return () => { done = true; };
  }, [id]);
  return value;
}

export function Preflight({ item, value }: { item: Experiment; value: Capacity | null | undefined }) {
  const limit = item.spec.limit;
  const short = value?.slots != null && value.slots < limit;
  const skipped = value?.inputs.reduce((sum,x)=>sum+x.skipped,0) ?? 0;
  return <div className="exp-capacity">
    <div role="status" aria-busy={value === undefined}>
      {short && <div className="exp-queue-warning">
        <strong>{l("部分作业可能需要排队","Some jobs may queue")}</strong>
        <div>{l(`计划同时提交 ${limit} 个作业，当前队列可能无法同时启动。仍可继续实验。`,
          `The queue may not start all ${limit} jobs together. You can still proceed.`)}</div>
        <details className="exp-reason">
          <summary>{l("查看原因","Why might jobs queue?")}</summary>
          {l("每个应用启动时需要为管理进程（AM）申请约 ","Each application requests about ")}{value.requestMB} MB
          {l("，队列的 AM 内存上限为 "," for its application master (AM). The queue AM limit is ")}{value.queueMB} MB{l("。",".")}
          {l(`仅按这项额度估算，最多可同时容纳 ${value.slots} 个应用。实际启动时间由 YARN 决定。`,
            ` Based on this limit alone, at most ${value.slots} can fit. YARN determines start times.`)}
        </details>
      </div>}
      {value === null && <span>{l("暂时无法读取输入统计和队列信息，提交时仍会核对输入。","Input totals and queue details are unavailable. Inputs will still be checked on submission.")}</span>}
    </div>
    {value && <details className="exp-input-check">
      <summary>{l("输入核对","Input checks")}{skipped > 0 &&
        <span className="exp-late"> · {l("预计跳过 ","Expected skips ")}{skipped.toLocaleString()} {l("行","rows")}</span>}</summary>
      {value.inputs.map(x => <div className="env-round" key={x.template}>
        <b>{name(x.template)}</b> · {x.rows.toLocaleString()} {l("行","rows")}
        {x.skipped > 0 && <> · {l("跳过 ","Skipped ")}{x.skipped.toLocaleString()}</>}
        <div>{x.template === "keywords" || x.template === "wordcount" ? l("词数 ","Tokens ") : l("有效记录 ","Valid records ")}{x.units.toLocaleString()}
          {(x.template === "sales" || x.template === "daily") && " · " + l("金额合计（分） ","Total (cents) ") + x.cents.toLocaleString()}</div>
      </div>)}
    </details>}
  </div>;
}

// One server observation, never add containers from different timestamps.
export function LiveJobs({ round, history }: { round: Round; history?: History }) {
  const point = history?.points.at(-1);
  const fresh = history && point && !point.reason && history.source === "live" &&
    history.now >= point.at && history.now - point.at <= 3 * history.periodMs;
  const active = round.tasks.filter(task => task.runId && !task.ended);
  if (!active.length) return null;
  const rows = active.map(task => {
    const run = fresh ? point.runs.find(x => x.runId === task.runId) : undefined;
    const apps = run?.apps.filter(a => !["FINISHED","FAILED","KILLED"].includes(a.state)) ?? [];
    const running = apps.some(x => x.state === "RUNNING");
    const waiting = apps.some(x => x.state === "ACCEPTED");
    const memory = apps.length && apps.every(x => x.memoryMB != null)
      ? apps.reduce((n,a)=>n+a.memoryMB!,0) : null;
    const cores = apps.length && apps.every(x => x.vcores != null)
      ? apps.reduce((n,a)=>n+a.vcores!,0) : null;
    return {task, running, waiting, memory, cores, blocked: apps.some(a => a.amBlocked)};
  });
  const countsKnown = rows.length > 1 && rows.every(r => r.running || r.waiting);
  return <div className="exp-live">
    {countsKnown && <b>{l("运行中 ","Running ")}{rows.filter(r=>r.running).length}
      {" · "}{l("等待调度 ","Waiting ")}{rows.filter(r=>r.waiting && !r.running).length}</b>}
    <small>{fresh ?
      l("采样于 ","Sampled at ") + new Date(point.at).toLocaleTimeString() : l("等待最新资源读数","Waiting for a fresh reading")}</small>
    {rows.map(({task, running, waiting, memory, cores, blocked}) => <div key={task.runId} className="live-job">
      <b>{name(task.template)}</b>
      <span>{running ? l("运行中","Running") : waiting ? l("等待调度","Accepted") : l("等待应用状态","Awaiting application status")}</span>
      <span>{waiting && !running && !memory && !cores ? "—" :
        <>{memory ?? "—"} MB · {cores ?? "—"} vCore</>}</span>
      {blocked && <details className="exp-reason">
        <summary>{l("查看排队原因","Why is it queued?")}</summary>
        {l("YARN 报告队列的应用管理进程（AM）资源已达上限。","YARN reports that the queue has reached its application master (AM) limit.")}
      </details>}
    </div>)}
  </div>;
}

export function Facts({item, data}: {item: Experiment; data: Report}) {
  const checks = data.checks;
  if (!checks) return null;
  const n = data.validation.planned;
  const parallel = item.rounds.filter(x=>x.limit>1);
  const peaks = parallel.map(r=>r.peakLaunchedJobs).filter((x): x is number => x != null);
  const facts = [
    [l("计划并发上限","Planned concurrency"),String(item.spec.limit)],
    [l("同时运行峰值（按应用）","Peak jobs by application"),peaks.length === parallel.length && peaks.length ? String(Math.max(...peaks)) : "—"],
    [l("输入核对通过","Inputs matched on successful runs"),checks.inputs+" / "+n],
    [l("输出与预期一致","Outputs matched"),checks.outputs+" / "+n],
  ];
  return <section className="exp-facts">
    {facts.map(([label,v])=><div key={label}><small>{label}</small><b>{v}</b></div>)}
  </section>;
}

export function CheckDetails({item, data}: {item: Experiment; data: Report}) {
  const observed = item.environment?.rounds;
  const interference = observed?.some(x => x.interference === "ENV_ACTIVITY");
  const full = data.validation.complete && observed?.length === item.rounds.length && observed.every(x => x.sealed && x.checks && !x.interference);
  const parallel = item.rounds.filter(x=>x.limit>1 && x.launchOverlap != null);
  const blocked = data.checks?.amBlockedRounds ?? [];
  return <>
    <div>{l("运行时提交计数","Submission count")} · {interference ? l("与本轮不符","Mismatch") : full ? l("与本轮一致","Matched") : l("证据不足","Unknown")}</div>
    <div>{l("有重叠的并发轮次","Rounds with overlap")} · {parallel.length ? parallel.filter(x=>x.launchOverlap).length+" / "+parallel.length : l("无法核对","Unknown")}</div>
    <small>{l("同时运行峰值按不同作业的 YARN 应用启动至结束区间计算，不能证明计算任务也同时执行。","The peak counts jobs with overlapping YARN application lifetimes after launch. Task execution may differ.")}</small>
    {!!blocked.length && <div>{l("YARN 报告 AM 资源受限 · 轮次 ","YARN reported an AM limit in rounds ")}{blocked.map(i=>i+1).join(", ")}</div>}
  </>;
}

export function FinishNotice({ item, samples }: {item: Experiment; samples?: History[]}) {
  const blocked = samples?.some(h => h.round%2 === 1 && item.rounds[h.round]?.launchOverlap === false &&
    h.points.some(p => p.runs.some(r=>r.apps.some(a=>a.amBlocked))));
  const dialog = useRef<HTMLDialogElement>(null);
  const watching = useRef(false);
  const count = item.rounds.filter(r=>r.limit>1 && r.end && r.launchOverlap===false).length;
  useEffect(()=>{
    if(item.started && !item.ended) watching.current = true;
    if(!watching.current || !item.ended) return;
    watching.current = false;
    if(count && item.state === "SUCCEEDED") dialog.current?.showModal();
  },[item.started,item.ended,item.state,count]);
  return <dialog ref={dialog} className="exp-notice" aria-labelledby="overlap-title">
    <h3 id="overlap-title">{l("部分作业没有同时运行","Sequential application launches")}</h3>
    <p>{l("有 ","Parallel rounds without post-launch overlap: ")}{count}{l(" 个并发轮次中，作业依次运行。结果已保留，可以比较提交方式的耗时，但无法判断同时计算能节省多少时间。",". Timings are preserved. These rounds measure submission strategies. Simultaneous computation was not established.")}</p>
    <details className="exp-reason">
      <summary>{l("查看详情","View details")}</summary>
      {l("未观察到重叠的轮次","Rounds without overlap")} · {item.rounds.flatMap((r,i)=>r.limit>1 && r.end && r.launchOverlap===false ? [i+1] : []).join(", ")}
      {blocked && <p>{l("YARN 在这些轮次中报告过应用管理进程（AM）资源受限。","YARN reported an application master (AM) limit in these rounds.")}</p>}
    </details>
    <form method="dialog"><button className="primary">{l("知道了","Got it")}</button></form>
  </dialog>;
}
