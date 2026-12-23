import { say as l } from "./work";

type Sample = {
  load: { at: string; running: number | null; pending: number | null; allocatedMB: number | null;
    vcores: number | null; activeNodes: number | null };
  base: { nodes: number; totalMB: number; cores: number; capacity: string; amLimitMB?: number | null } | null;
  queueMB: number | null;
  queueCores: number | null;
  queueApps: number | null;
  availableMB: number | null;
  availableCores: number | null;
  containers: number | null;
};
type Stage = {
  index: number;
  since: string;
  last: string;
  policy: { intervalMs: number; samples: number; timeoutMs: number };
  admitted: string | null;
  releaseMs: number | null;
  reason: string;
  interference: string;
  sealed?: string | null;
  streak: number;
  checks: number;
  first: Sample;
  current: Sample;
  window: Sample[];
};
export type Environment = { rounds: Stage[]; requested?: string | null };

export function envReason(code: string) {
  const labels: Record<string, [string, string]> = {
    ENV_LEGACY: ["历史记录未采集稳定性证据", "Stability was not recorded for this run"],
    ENV_UNKNOWN: ["缺少环境证据", "Environment evidence missing"],
    ENV_MISMATCH: ["节点或队列资源与基准不符", "Nodes or queue differ from baseline"],
    ENV_ACTIVITY: ["集群提交数量与本轮应用数不符", "Cluster submissions differ from this round’s applications"],
    ENV_GAP: ["运行时环境采样中断", "Environment monitoring interrupted"],
    ENV_TIMEOUT: ["等待超时，未提交下一轮。请在空闲时重试。", "Wait expired. Retry when the cluster is idle."],
    LOAD_CHANGED: ["各轮起点负载不同", "Starting loads differ"],
    SOURCE_CHANGED: ["集群身份已变化", "Cluster identity changed"],
    STALE: ["采样已过期，重新检查", "Stale sample, checking again"],
    NODE_HEALTH: ["等待健康节点恢复", "Waiting for healthy nodes"],
    QUEUE_UNKNOWN: ["无法确认目标队列", "Target queue unavailable"],
    QUEUE_STOPPED: ["目标队列未运行", "Queue stopped"],
    BUSY: ["正在等待集群和队列空闲", "Waiting for cluster and queue to become idle"],
  };
  return labels[code] ? l(...labels[code]) : "";
}
const seconds = (ms: number | null) => ms == null || ms < 0 ? "—" : (ms / 1000).toFixed(1) + " s";
const waitMs = (s: Stage, ended: string | null) =>
  Math.max(0, Date.parse(s.admitted ?? ended ?? s.last) - Date.parse(s.since));
const resources = (s: Sample) =>
  [l("运行", "Running") + " " + (s.load.running ?? "—"),
   l("等待", "Pending") + " " + (s.load.pending ?? "—"),
   (s.load.allocatedMB ?? "—") + " MB", (s.load.vcores ?? "—") + " vCore",
   (s.load.activeNodes ?? "—") + l(" 个节点", " nodes")].join(" · ");

export function EnvironmentStatus({ environment, started, ended, comparable, optimization = false, children }: {
  environment?: Environment; started: string | null; ended: string | null;
  comparable?: boolean; optimization?: boolean; children?: React.ReactNode;
}) {
  const rows = environment?.rounds;
  const s = rows?.at(-1);
  if (!started || !environment) return null;
  if (!s || !rows) return ended ? <p>{envReason("ENV_LEGACY")}</p> : null;
  const waiting = !ended && !s.admitted;
  const baseline = rows[0].current.base;
  const reason = rows.find(x => x.interference)?.interference || s.reason;
  const title = waiting ? (reason ? envReason(reason) || l("正在重新读取集群状态", "Checking cluster status again")
      : l("正在确认资源稳定", "Checking resource stability"))
    : !ended ? l("本轮已通过起点检查", "Start checks passed")
    : comparable === true ? l("各轮起点与运行检查通过", "Start and runtime checks passed")
    : optimization && !reason ? l("环境检查记录", "Environment checks")
    : l("逐轮环境记录", "Round observations");
  return <section className={waiting ? "env-status" : "env-status env-compact"}>
    {waiting && <div className="row" role="status">
      <strong>{title}</strong>
      <small>{s.streak} / {s.policy.samples} · {seconds(waitMs(s, ended))}</small>
    </div>}
    {waiting && <>
      <progress value={s.streak} max={s.policy.samples} aria-label={l("连续稳定采样", "Consecutive stable samples")} />
      <div>{resources(s.current)}</div>
      <small>{l("空闲后自动开始，无需操作。每轮最多等待 ", "Starts automatically when idle. Wait limit per round ")}{seconds(s.policy.timeoutMs)}</small>
      {baseline && reason === "ENV_MISMATCH" && <div>{l("基准节点", "Baseline nodes")} {baseline.nodes} · {baseline.totalMB} MB · {baseline.cores} vCore</div>}
    </>}
    {!waiting && reason && reason !== "BUSY" && <p>{envReason(reason) || l("环境证据不足", "Insufficient environment evidence")}</p>}
    <details>
      <summary>{l("运行环境详情", "Run environment details")}</summary>
      {!waiting && <strong>{title}</strong>}
      {children}
      <div>{l("累计等待 ", "Wait ")}
        {seconds(rows.reduce((n,x)=>n+waitMs(x, ended),0))}
        {ended && " · " + (environment.requested ? l("含准备总计 ", "Including preparation ") : l("批次用时 ", "Batch wall time ")) + seconds(Date.parse(ended)-Date.parse(environment.requested ?? started))}
      </div>
      <small>{l("总时间包含环境等待，各轮计时从首次提交开始。后台清理单独计时。", "Batch time includes waiting. Each round starts at submission. Cleanup is separate.")}</small>
      {rows.map(x=><div key={x.index} className="env-round">
        <b>{optimization ? l("第 ", "Round ") + (x.index+1) + l(" 轮", "") :
          (Math.floor(x.index/2)+1) + (x.index%2 ? l(" · 并发", " · Parallel") : l(" · 串行", " · Serial"))}</b>
        {" · "}{x.streak}/{x.policy.samples}{" · "}{l("等待 ", "Wait ")}{seconds(waitMs(x, ended))}
        <div>{l("首个读数", "First reading")} · {resources(x.first)}</div>
        {x.current.load.at !== x.first.load.at && <div>{x.admitted ? l("提交前", "Before dispatch") : l("最新读数", "Latest reading")} · {resources(x.current)}</div>}
        <div>{l("队列已用", "Queue used")} {x.current.queueMB ?? "—"} MB · {x.current.queueCores ?? "—"} vCore
          {" · "}{l("运行中检查 ", "Runtime checks ")}{x.checks}
          {x.current.base?.amLimitMB != null && <> · {l("队列 AM 内存上限 ","Queue AM limit ")}{x.current.base.amLimitMB} MB</>}</div>
        <small>{l("等到空闲 ", "Until idle ")}{seconds(x.releaseMs)} · {l("确认稳定 ", "Stability check ")}
          {seconds(!x.admitted || x.releaseMs == null ? null : waitMs(x, ended)-x.releaseMs)}</small>
        <div>{x.window.map(m=>new Date(m.load.at).toLocaleTimeString()).join(" → ")}</div>
        {x.interference && <b>{envReason(x.interference)}</b>}
      </div>)}
    </details>
  </section>;
}
