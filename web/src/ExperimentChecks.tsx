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
export function Preflight({ item }: { item: Experiment }) {
  const [value, set] = useState<Capacity | null>();
  useEffect(() => {
    let done = false;
    api<Capacity>("/experiments/" + item.id + "/capacity")
      .then(x => { if (!done) set(x); }, () => { if (!done) set(null); });
    return () => { done = true; };
  }, [item.id]);
  const limit = item.spec.limit;
  const short = value?.slots != null && value.slots < limit;
  return <section className="env-status exp-capacity" role="status">
    <strong>{value === undefined ? l("检查队列资源…","Checking queue…")
      : value?.slots == null ? l("暂时无法估算并发容量","Concurrency estimate unavailable")
      : short ? l("并发提交后可能需要排队","Jobs may queue after submission")
      : l("队列的 AM 内存额度可容纳计划申请","Planned requests fit the queue AM memory limit")}</strong>
    {value !== undefined && (value?.slots != null ?
      <div>{l("计划同时提交 ","Submit up to ")}{limit} · {l("队列 AM 上限 ","Queue AM limit ")}{value.queueMB} MB · {l("每个应用约 ","Per application ≈ ")}{value.requestMB} MB
        <br/>{l("只按 AM 内存估算，最多容纳 ","Estimated from AM memory alone, at most ")}{value.slots}{l(" 个应用。实际启动时间由 YARN 决定。"," applications. YARN determines launch times.")}</div>
      : <div>{item.spec.tasks.some(x => x.template === "daily")
        ? l("Hive 可能使用不同的资源配置，可直接继续实验。","Hive may use different resources. You can continue.")
        : l("队列或客户端配置不全，可继续实验。旧客户端可在设置中重新检查并保存。","Queue or client data is missing. Continue or recheck and save the client in Settings.")}</div>)}
    {value?.inputs?.length ? <details open={value.inputs.some(x => x.skipped > 0)}>
      <summary>{l("输入核对 · 预计跳过 ","Input checks · Expected skips ")}{value.inputs.reduce((sum,x)=>sum+x.skipped,0)}{l(" 行"," rows")}</summary>
      {value.inputs.map(x => <div className="env-round" key={x.template}>
        <b>{name(x.template)}</b> · {x.rows.toLocaleString()} {l("行","rows")} · {l("跳过 ","Skipped ")}{x.skipped}
        <div>{x.template === "keywords" || x.template === "wordcount" ? l("词数 ","Tokens ") : l("有效记录 ","Valid records ")}{x.units.toLocaleString()}
          {(x.template === "sales" || x.template === "daily") && " · " + l("金额合计（分） ","Total (cents) ") + x.cents.toLocaleString()}</div>
      </div>)}
    </details> : null}
  </section>;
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
  const countsKnown = rows.every(r => r.running || r.waiting);
  return <div className="exp-live">
    {countsKnown && <b>{l("运行中 ","Running ")}{rows.filter(r=>r.running).length}
      {" · "}{l("等待调度 ","Waiting ")}{rows.filter(r=>r.waiting && !r.running).length}</b>}
    <small>{l("提交上限 ","Submission limit ")}{round.limit} · {fresh ?
      l("采样于 ","Sampled at ") + new Date(point.at).toLocaleTimeString() : l("等待最新资源读数","Waiting for a fresh reading")}</small>
    {rows.map(({task, running, waiting, memory, cores, blocked}) => <div key={task.runId} className="live-job">
      <b>{name(task.template)}</b>
      <span>{running ? l("运行中","Running") : waiting ? l("等待调度","Accepted") : l("等待应用状态","Awaiting application status")}</span>
      <span>{memory ?? "—"} MB · {cores ?? "—"} vCore</span>
      {blocked && <small>{l("YARN 报告 AM 资源已达限制，应用正在排队。","YARN reports an AM limit. The application is queued.")}</small>}
    </div>)}
  </div>;
}

export function Facts({item, data}: {item: Experiment; data: Report}) {
  const checks = data.checks;
  if (!checks) return null;
  const n = data.validation.planned;
  const interference = item.environment?.rounds.some(x => x.interference === "ENV_ACTIVITY");
  const observed = item.environment?.rounds;
  const full = data.validation.complete && observed?.length === item.rounds.length && observed.every(x => x.sealed && x.checks && !x.interference);
  const parallel = item.rounds.filter(x=>x.limit>1);
  const known = parallel.filter(x=>x.launchOverlap != null);
  const peaks = parallel.map(r=>r.peakLaunchedJobs).filter((x): x is number => x != null);
  const limits = observed?.map(x => x.current.base?.amLimitMB?.toString());
  const am = limits?.[0];
  const showLimit = am != null && limits?.every(m => m === am);
  const facts = [
    [l("计划并发上限","Planned concurrency"),String(item.spec.limit)],
    [l("作业峰值（按应用）","Peak active jobs"),peaks.length === parallel.length && peaks.length ? String(Math.max(...peaks)) : "—"],
    [l("输入核对通过","Inputs matched on successful runs"),checks.inputs+" / "+n],
    [l("输出与预期一致","Outputs matched"),checks.outputs+" / "+n],
    [l("运行时提交计数","Submission count"),interference ? l("与本轮不符","Mismatch") : full ? l("与本轮一致","Matched") : l("证据不足","Unknown")],
    [l("有重叠的并发轮次","Rounds with overlap"),known.length ? known.filter(x=>x.launchOverlap).length+" / "+known.length : l("无法核对","Unknown")],
  ];
  return <section className="exp-facts">
    {facts.map(([label,v])=><div key={label}><small>{label}</small><b>{v}</b></div>)}
    {(showLimit || checks.amBlockedRounds.length > 0) && <p>
      {showLimit && <span>{l("本次队列 AM 内存上限 ","Recorded queue AM memory limit ")}{am} MB</span>}
      {!!checks.amBlockedRounds.length && <span>{l("YARN 报告 AM 资源受限 · 轮次 ","YARN reported an AM limit in rounds ")}{checks.amBlockedRounds.map(i=>i+1).join(", ")}</span>}
    </p>}
  </section>;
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
    <h3 id="overlap-title">{l("并发提交后，部分轮次未同时运行","Sequential application launches")}</h3>
    <p>{l("应用启动后没有重叠的并发轮次共 ","Parallel rounds without post-launch overlap: ")}{count}{l(" 轮。已保留实际耗时。可以比较提交策略，但无法据此判断同时计算的收益。",". Timings are preserved. These rounds measure submission strategies. Simultaneous computation was not established.")}</p>
    {blocked && <p>{l("YARN 在未重叠的轮次中报告过 AM 资源限制。","YARN reported an AM limit in a round without overlap.")}</p>}
    <form method="dialog"><button className="primary">{l("知道了","Got it")}</button></form>
  </dialog>;
}
