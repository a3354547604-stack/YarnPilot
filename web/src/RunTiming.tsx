import { useState } from "react";
import { api, problem, say as l } from "./work";

type Metric = number | null | undefined;
type Detail = {
  run: {
    elapsedMs: Metric;
    yarnMs: Metric;
    outsideMs: Metric;
    launchWaitMs: Metric;
    trace?: {
      stages: Record<string, number>;
      events: {at:string; state:string; issue:string}[];
    } | null;
  };
  input?: { preparationMs: Metric; copyMs: Metric; cleanupMs: Metric } | null;
  scope: string | null;
  cleanupState: string | null;
};

function duration(ms: Metric) {
  return ms == null ? "—" : ms < 1000 ? ms + " ms" : (ms / 1000).toFixed(2) + " s";
}

export function TimingPanel({ id }: { id: string }) {
  const [data, setData] = useState<Detail>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setData(await api<Detail>("/runs/" + id + "/timing"));
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  const run = data?.run;
  const stages = run?.trace?.stages;
  const problems = run?.trace?.events.filter(event => event.issue);
  const input = data?.input;
  const row = (name:string, ms:Metric) => <div><dt>{name}</dt><dd>{duration(ms)}</dd></div>;
  return (
    <details className="run-timing" onToggle={e => { if (e.currentTarget.open) void load(); }}>
      <summary>{l("耗时明细", "Timing breakdown")}</summary>
      {error && <p role="alert">{error}</p>}
      {run && <>
        <dl>
          {row(l("提交到结束", "Submission to finish"), run.elapsedMs)}
          {row(l("YARN 应用", "YARN applications"), run.yarnMs)}
          {row(l("应用时段外", "Outside YARN"), run.outsideMs)}
          {row(l("其中排队及启动", "YARN wait and launch"), run.launchWaitMs)}
        </dl>
        <p>{l("重叠的应用时间只算一次。排队和启动计入 YARN，应用时段外还包括客户端通信和等待状态更新。", "Overlapping applications count once. YARN includes waiting and launch. Outside time includes client communication and polling.")}</p>
        {stages && <>
          <strong>{l("各阶段用时", "Stage timings")}</strong>
          <dl>
            {row(l("等待派发", "Dispatch wait"), stages.dispatch)}
            {row(l("执行前检查", "Pre-check"), stages.pre)}
            {row(l("执行命令及等待", "Command and wait"), stages.engine)}
            {row(l("其中提交作业", "Job submission within command"), stages.submit)}
            {row(l("读取结果", "Read output"), stages.read)}
            {row(l("核验结果", "Verify output"), stages.verify)}
            {row(l("执行后检查", "Post-check"), stages.post)}
          </dl>
          {(stages.Map != null || stages.Reduce != null) && <>
            <dl>
              {row(l("Map 任务累计", "Map task sum"), stages.Map)}
              {row(l("Reduce 任务累计", "Reduce task sum"), stages.Reduce)}
            </dl>
            <p>{l("任务用时包含读写。多个任务可并行，累计用时不能直接当作等待时间。", "Tasks include I/O and can overlap. Their sum is not wall time.")}</p>
          </>}
        </>}
        {input && <>
          <strong>{data.scope === "run" ? l("输入副本", "Input copy") : l("整批作业共享的输入副本", "Shared batch input")}</strong>
          <dl>
            {row(l("提交前准备", "Before submission"), input.preparationMs)}
            {row(l("其中复制文件", "Copy within preparation"), input.copyMs)}
            {row(l("结束后清理", "Cleanup after completion"), input.cleanupMs)}
          </dl>
          {data.cleanupState !== "RELEASED" && <p>{data.cleanupState === "CHECK" ? l("临时文件需复核", "Temporary files require review") : l("清理尚未完成", "Cleanup pending")}</p>}
        </>}
        {problems?.map((event, i) => <p key={i}>{new Date(event.at).toLocaleTimeString()} · {event.state} · {event.issue}</p>)}
        <p>{l("各阶段可能重叠，请勿相加。缺少记录或时间戳不一致时显示 —。", "Stages can overlap. Missing or inconsistent timestamps appear as —.")}</p>
      </>}
      <button className="more" disabled={busy} onClick={load}>{busy ? l("读取中…", "Loading…") : l("刷新耗时", "Refresh timings")}</button>
    </details>
  );
}
