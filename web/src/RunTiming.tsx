import { ChevronDown, RefreshCw, Timer } from "lucide-react";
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
  const row = (name: string, ms: Metric, nested = false) => (
    <div className={nested ? "timing-included" : undefined}>
      <dt>{name}</dt><dd>{duration(ms)}</dd>
    </div>
  );
  const showRatio = run?.elapsedMs != null && run.elapsedMs > 0 &&
    run.yarnMs != null && run.outsideMs != null &&
    run.yarnMs + run.outsideMs === run.elapsedMs;
  const shared = data?.scope !== "run";
  return (
    <details className="run-timing" onToggle={e => {
      if (e.target === e.currentTarget && e.currentTarget.open) void load();
    }}>
      <summary>
        <Timer size={16} />
        {l("耗时明细", "Timing breakdown")}
        <ChevronDown size={16} />
      </summary>
      <div className="timing-content" aria-busy={busy}>
        {error && <p role="alert">{error}</p>}
        {run && <>
          <div className="timing-total">
            <span>{l("提交作业到完成", "Submission to finish")}</span>
            <b>{duration(run.elapsedMs)}</b>
          </div>
          {showRatio && (
            <div className="timing-share" aria-hidden="true">
              <span style={{flex: run.yarnMs!}} />
              <span style={{flex: run.outsideMs!}} />
            </div>
          )}
          <dl className="timing-parts">
            {row(l("YARN 应用用时", "YARN applications"), run.yarnMs)}
            {row(l("应用时段外", "Outside YARN"), run.outsideMs)}
          </dl>
          <p className="timing-note">
            {run.launchWaitMs != null
              ? l(`YARN 用时中有 ${duration(run.launchWaitMs)} 用于排队和启动。`,
                  `YARN includes ${duration(run.launchWaitMs)} of waiting and launch. `)
              : l("未获取到排队与启动用时。", "Wait and launch timing unavailable. ")}
            {showRatio
              ? l("应用时段外包括客户端通信、等待状态更新等。", "Outside time includes communication and status polling.")
              : l("缺少计时或时间戳不一致时显示 —。", "Missing or inconsistent times appear as —.")}
          </p>
          {stages && Object.keys(stages).length > 0 && (
            <details className="timing-section">
              <summary>{l("执行步骤", "Execution stages")}<ChevronDown size={15} /></summary>
              <dl>
                {row(l("等待派发", "Dispatch wait"), stages.dispatch)}
                {row(l("执行前检查", "Pre-check"), stages.pre)}
                {row(l("执行命令及等待", "Command and wait"), stages.engine)}
                {row(l("其中提交作业", "Including submission"), stages.submit, true)}
                {row(l("读取结果", "Read output"), stages.read)}
                {row(l("核验结果", "Verify output"), stages.verify)}
                {row(l("执行后检查", "Post-check"), stages.post)}
              </dl>
              {(stages.Map != null || stages.Reduce != null) && <>
                <dl>
                  {row(l("Map 任务累计", "Map task sum"), stages.Map)}
                  {row(l("Reduce 任务累计", "Reduce task sum"), stages.Reduce)}
                </dl>
                <p>{l("Map 和 Reduce 累计各任务的处理和读写时间，多个任务可以同时运行。", "Map and Reduce totals include I/O and tasks can run concurrently.")}</p>
              </>}
              <p>{l("步骤可能重叠，请勿相加。多个 YARN 应用重叠的时间只算一次。缺失项显示 —。", "Stages can overlap. Overlapping YARN intervals count once. Missing times appear as —.")}</p>
            </details>
          )}
          {input && <>
            <details className="timing-section">
              <summary>
                {shared ? l("整批作业共享的输入副本", "Shared batch input") : l("输入副本", "Input copy")}
                <ChevronDown size={15} />
              </summary>
              <dl>
                {row(l("提交前准备", "Before submission"), input.preparationMs)}
                {row(l("其中复制文件", "Including file copy"), input.copyMs, true)}
                {row(l("结束后清理", "Cleanup after completion"), input.cleanupMs)}
              </dl>
              <p>{shared
                ? l("整批作业共用这份副本，准备与清理时间不计入单个作业。", "Preparation and cleanup apply to the batch, not each job.")
                : l("准备和清理在作业计时范围外。", "Preparation and cleanup fall outside job time.")}</p>
            </details>
            {data.cleanupState !== "RELEASED" && <p role="status">{data.cleanupState === "CHECK" ? l("临时文件需复核", "Temporary files require review") : l("清理尚未完成", "Cleanup pending")}</p>}
          </>}
          {problems?.map((event, i) => <p key={i}>{new Date(event.at).toLocaleTimeString()} · {event.state} · {event.issue}</p>)}
        </>}
        <button type="button" className="more" disabled={busy} onClick={load}>
          <RefreshCw size={13} className={busy ? "busy-icon" : undefined} />
          {busy ? l("读取中…", "Loading…") : l("刷新耗时", "Refresh timings")}
        </button>
      </div>
    </details>
  );
}
