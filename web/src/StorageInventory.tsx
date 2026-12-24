import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  RefreshCw,
  ChartPie,
  FolderOpen,
  ShieldCheck,
  CircleAlert,
} from "lucide-react";
import { api, type Binding, say as l, localStamp, problem } from "./work";
import { sizeLabel } from "./InputWriter";
import { GlassSelect } from "./GlassSelect";
import { CopyButton } from "./CopyButton";
import "./storage.css";

type Size = {
  logical: number;
  space: number;
  files: number;
  directories: number;
  namesQuota: number;
  spaceQuota: number;
  modified: number;
  inode: string;
};
type Finding = {
  path: string;
  state: string;
  reason: string;
  attempts: number;
  reference: string | null;
  name: string;
  runId: string | null;
  localBytes: number | null;
};
type Output = {
  path: string;
  name: string;
  id: string | null;
  batch: string | null;
  state: string;
  template: string;
  ended: boolean;
};
type Snapshot = {
  sizes: Record<string, Size>;
  issues: Record<string, string>;
  availability: Record<string, string>;
  outputs: Output[];
  temporary: Finding[];
  capacity: number | null;
  remaining: number | null;
  at: string;
};
type Props = {
  back: () => void;
  browse: (path: string) => void;
  openRun: (id: string) => void;
  binding: Binding;
};
const bytes = (n?: number | null) => (n == null || n < 0 ? "—" : sizeLabel(n));
const count = (n?: number) => (n == null ? "—" : n.toLocaleString());
const status = (code: string) =>
  (
    ({
      CHECK: l("需检查", "Check"),
      UNLINKED: l("来源未知", "Unknown source"),
      RETRY: l("等待重试", "Retry pending"),
      READY: l("受保护", "Protected"),
      ACTIVE: l("正在使用", "In use"),
      WRITING: l("上传中", "Uploading"),
      PENDING: l("操作待确认", "Pending"),
      CLEANUP: l("等待收尾", "Finishing"),
      PREPARING: l("准备中", "Preparing"),
      UNKNOWN: l("未能确认", "Unknown"),
      MISSING: l("路径未找到", "Path missing"),
      PRESENT: l("存在", "Present"),
      DENIED: l("无读取权限", "Access denied"),
      LINK: l("跳过符号链接", "Link skipped"),
      LIMIT: l("已达明细上限", "Detail limit reached"),
      CAPACITY: l("集群容量不可用", "Capacity unavailable"),
      UNAVAILABLE: l("暂时无法读取", "Unavailable"),
    }) as Record<string, string>
  )[code] ?? code;
const attention = (f: Finding) =>
  ["CHECK", "UNLINKED", "RETRY"].includes(f.state);
function hint(f: Finding) {
  if (f.state === "WRITING" || f.state === "PENDING")
    return l(
      "写入可能尚未结束，稍后刷新确认。",
      "A writer may still be active. Check again later.",
    );
  if (f.state === "RETRY")
    return l(
      "客户端上次未完成收尾，请检查连接后再查看。",
      "Check connectivity and refresh after the next attempt.",
    );
  if (!attention(f))
    return l(
      "由作业生命周期管理，等待任务完成。",
      "Managed by the job lifecycle. Wait for completion.",
    );
  if (f.reason === "LOCAL")
    return l(
      "上传中断，部分内容仍保存在服务所在的电脑上。",
      "Check the interrupted request and local staging file.",
    );
  if (f.reason === "INPUT_CHANGED")
    return l(
      "副本身份或内容变化，请核对原始作业和校验记录。",
      "Copy changed. Check job and validation evidence.",
    );
  if (f.reason === "NO_SEAL")
    return l(
      "缺少早期副本凭据，无法确认归属。",
      "Legacy copy has no identity evidence.",
    );
  if (f.reason === "NO_RECORD")
    return l(
      "没有找到对应的上传或运行记录，文件可能仍在使用。",
      "No matching record. Check other writers.",
    );
  if (f.reason === "HIVE" || f.path.endsWith("-work"))
    return l(
      "请检查 Hive 作业是否已经结束，以及目录中是否有其他文件。",
      "Check the Hive run and unexpected scratch files.",
    );
  return l(
    "核对工作区、操作日志和路径归属。",
    "Check workspace, logs and ownership.",
  );
}
function Quota({
  label,
  used,
  total,
  names = false,
}: {
  label: string;
  used?: number;
  total?: number | null;
  names?: boolean;
}) {
  if (total == null || total < 0) return null;
  const fmt = names ? count : bytes;
  const free =
    used != null && total != null && total >= 0
      ? Math.max(0, total - used)
      : undefined;
  return (
    <div className="si-quota">
      <span>{label}</span>
      <strong title={free == null ? "" : count(free) + (names ? "" : " B")}>
        {fmt(free)}
      </strong>
      {used != null ? (
        <>
          <div className="si-meter">
            <i
              style={{
                width: Math.min(100, (used * 100) / Math.max(1, total)) + "%",
              }}
            />
          </div>
          <small>
            {l("已用 ", "Used ")}
            {fmt(used)} / {fmt(total)}
          </small>
        </>
      ) : (
        <small>{l("无法读取", "Unavailable")}</small>
      )}
    </div>
  );
}
function Summary({ data }: { data: Snapshot }) {
  const { sizes: s, issues } = data,
    root = s["."];
  const groups = [
    ["inputs", l("输入文件", "Inputs")],
    ["outputs", l("作业输出", "Outputs")],
    ["runs", l("早期作业结果", "Earlier results")],
    [".temp", l("临时文件", "Temporary")],
  ];
  const rows = groups.filter(
    ([path]) => path !== "runs" || s[path] || issues[path],
  );
  const others = Object.keys(s).filter(
    (p) => p !== "." && !p.includes("/") && !groups.some(([k]) => p === k),
  );
  for (const path of others) rows.push([path, l("其他 · ", "Other · ") + path]);
  const colors = ["#128ad6", "#10ab99", "#a08be8", "#ed9b41", "#748da1"];
  const color = (path: string) =>
    colors[groups.findIndex(([k]) => k === path)] ?? colors[4];
  return (
    <div className="si-summary">
      <div className="si-hero">
        <div className="si-main">
          <span>
            {l("当前目录占用（含副本）", "Workspace · with replicas")}
          </span>
          <strong title={root ? count(root.space) + " B" : ""}>
            {bytes(root?.space)}
          </strong>
          <small>
            {l("原始大小 ", "Original ")}
            {bytes(root?.logical)} ·{" "}
            <span style={{ whiteSpace: "nowrap" }}>
              {count(root?.files)} {l("个文件", "files")}
            </span>
          </small>
        </div>
        <Quota
          label={l("当前目录剩余配额", "Workspace quota left")}
          total={root?.spaceQuota}
          used={root?.space}
        />
        <Quota
          names
          label={l("还可创建的文件和目录数", "File and folder quota left")}
          total={root?.namesQuota}
          used={root ? root.files + root.directories : undefined}
        />
      </div>
      <div className="si-bar" aria-hidden="true">
        {rows.map(([p]) =>
          s[p]?.space > 0 ? (
            <i
              key={p}
              style={{
                background: color(p),
                width:
                  Math.min(
                    100,
                    (s[p].space * 100) / Math.max(1, root?.space ?? 0),
                  ) + "%",
              }}
            />
          ) : null,
        )}
      </div>
      <div className="si-legend">
        {rows.map(([p, label]) => (
          <span key={p}>
            <i style={{ background: color(p) }} />
            {label}{" "}
            <b title={s[p] ? count(s[p].space) + " B" : ""}>
              {s[p]
                ? bytes(s[p].space)
                : issues[p]
                  ? "—"
                  : l("未创建", "Absent")}
            </b>
          </span>
        ))}
      </div>
    </div>
  );
}
function folderLabel(path: string) {
  const labels = new Map([
    [".", l("整个工作目录", "Workspace total")],
    ["inputs", l("输入文件", "Inputs")],
    ["outputs", l("作业输出", "Job outputs")],
    ["runs", l("早期作业输出", "Earlier job outputs")],
    ["outputs/jobs", l("普通作业", "Jobs")],
    ["outputs/experiments", l("性能实验", "Experiments")],
    ["outputs/optimizations", l("自动优化", "Optimizations")],
    [".temp", l("临时文件", "Temporary files")],
    [".temp/uploads", l("上传暂存", "Uploads in progress")],
    [".temp/executions", l("作业运行文件", "Job working files")],
  ]);
  return labels.get(path) ?? path;
}
function reported(value: number | null) {
  if (value == null) return "—";
  return value >= 1024 ** 4
    ? (value / 1024 ** 4).toFixed(2) + " TiB"
    : bytes(value);
}
function Details({ data }: { data: Snapshot }) {
  const rows = Object.keys(data.sizes).filter(
    (p) =>
      p === "." ||
      !p.includes("/") ||
      /^\.temp\/[^/]+$/.test(p) ||
      /^outputs\/[^/]+$/.test(p),
  );
  return (
    <div className="si-body">
      <div className="si-grid si-head">
        <span>{l("目录", "Path")}</span>
        <span>{l("文件数", "Files")}</span>
        <span>{l("文件大小", "File size")}</span>
        <span>{l("含副本占用", "With replicas")}</span>
      </div>
      {rows.map((p) => {
        const s = data.sizes[p];
        return (
          <div key={p} className="si-grid" data-sub={p.includes("/")}>
            <b title={p}>
              {folderLabel(p)}
              {p !== "." && folderLabel(p) !== p && <code>{p}</code>}
            </b>
            <span>{count(s.files)}</span>
            <span title={count(s.logical) + " B"}>{bytes(s.logical)}</span>
            <span title={count(s.space) + " B"}>{bytes(s.space)}</span>
          </div>
        );
      })}
      <p>
        {l(
          "HDFS 会为文件保存副本。父目录的用量已包含子目录，配额仅显示当前工作目录的设置。",
          "HDFS stores replicas. Parent totals include subfolders. Quotas apply to this workspace root.",
        )}
      </p>
      <details className="si-cluster">
        <summary>
          {l("查看整个集群上报的容量", "Show capacity reported by the cluster")}
        </summary>
        <div>
          <span>
            {l("总容量", "Total")}{" "}
            <b title={data.capacity == null ? "" : count(data.capacity) + " B"}>
              {reported(data.capacity)}
            </b>
          </span>
          <span>
            {l("剩余空间", "Remaining")} <b>{reported(data.remaining)}</b>
          </span>
        </div>
        <p>
          {l(
            "HDFS 将各数据节点上报的容量相加。多个容器共用一块磁盘时，可能重复计算同一份空间。实际能写入多少还取决于宿主机、目录配额和副本数。",
            "HDFS sums DataNode reports. Containers sharing a disk may count it more than once. Host free space, quotas and replication limit writes.",
          )}
        </p>
      </details>
    </div>
  );
}
function Temporary({
  data,
  openRun,
}: {
  data: Snapshot;
  openRun: Props["openRun"];
}) {
  const list = [...data.temporary].sort(
    (a, b) => Number(attention(b)) - Number(attention(a)),
  );
  if (!list.length)
    return (
      <p className="si-empty">
        {l(
          "本次检查没有发现上传或作业产生的临时文件。",
          "No temporary objects in the scanned scope.",
        )}
      </p>
    );
  return (
    <div className="si-body">
      <p>
        {l(
          "上传时会暂存文件，作业运行时也会创建输入副本。中断或找不到来源的文件会保留供检查。本机暂存不计入 HDFS 用量。",
          "Uploads and jobs create temporary files and input copies. Interrupted or unlinked files are kept for review. Local files are excluded from HDFS totals.",
        )}
      </p>
      {list.map((f) => {
        const local = f.reason === "LOCAL",
          presence = data.availability[f.path],
          size = data.sizes[f.path];
        const children = Object.keys(data.sizes).filter((k) =>
          k.startsWith(f.path + "/"),
        );
        return (
          <details key={f.path + "|" + f.reference} className="si-item">
            <summary>
              <span className="si-tag" data-review={attention(f)}>
                {status(f.state)}
              </span>
              <span>
                <b>
                  {local
                    ? f.state === "WRITING"
                      ? l("本机上传中", "Local upload in progress")
                      : l("未完成的本机上传", "Interrupted local upload")
                    : f.name ||
                      (f.path.startsWith(".temp/uploads/")
                        ? l("HDFS 上传暂存", "HDFS upload staging")
                        : f.path.startsWith(".temp/executions/")
                          ? l("作业临时目录", "Job working folder")
                          : l("其他临时文件", "Other temporary files"))}
                </b>
                <small>{hint(f)}</small>
              </span>
              <b>
                {presence === "PRESENT"
                  ? bytes(local ? f.localBytes : size?.space)
                  : status(presence)}
              </b>
            </summary>
            <div>
              <code>
                {local ? l("本机 · ", "Local · ") : "HDFS · "}
                {f.path}
              </code>
              {f.reference && (
                <span>
                  {l("关联记录", "Reference")} · {f.reference}
                </span>
              )}
              {f.reason &&
                !["LOCAL", "NO_RECORD", "HIVE"].includes(f.reason) && (
                  <span>
                    {l("最近原因", "Last reason")} · {f.reason}
                  </span>
                )}
              {f.attempts > 0 && (
                <span>
                  {l("已尝试", "Attempts")} · {f.attempts}
                </span>
              )}
              {size && (
                <span>
                  {l("修改时间", "Modified")} · {localStamp(size.modified)}　
                  {l("文件大小", "File size")} · {bytes(size.logical)}
                </span>
              )}
              {[f.path, ...children].map((k) =>
                data.sizes[k] && data.sizes[k].inode !== "-" ? (
                  <code key={k}>
                    {k.split("/").slice(-2).join("/")} · inode{" "}
                    {data.sizes[k].inode} · {count(data.sizes[k].logical)} B
                  </code>
                ) : null,
              )}
              {f.runId && (
                <button className="more" onClick={() => openRun(f.runId!)}>
                  {l("查看运行记录", "View run")} <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
function Outputs({
  data,
  browse,
  openRun,
}: {
  data: Snapshot;
  browse: Props["browse"];
  openRun: Props["openRun"];
}) {
  const [group, setGroup] = useState(""),
    [date, setDate] = useState(""),
    [batch, setBatch] = useState(""),
    [query, setQuery] = useState("");
  const groups: Record<string, string> = {
    jobs: l("普通作业", "Jobs"),
    experiments: l("性能实验", "Experiments"),
    optimizations: l("自动优化", "Optimizations"),
    legacy: l("其他输出", "Other outputs"),
  };
  const kind = (o: Output) =>
    o.path.match(/^outputs\/(jobs|experiments|optimizations)\//)?.[1] ??
    "legacy";
  const day = (o: Output) => o.path.match(/\/(\d{4}-\d\d-\d\d)\//)?.[1] ?? "";
  const dates = [...new Set(data.outputs.map(day).filter(Boolean))]
    .sort()
    .reverse();
  const batches = [
    ...new Set(
      data.outputs
        .map((o) => o.batch)
        .filter(
          (v): v is string => !!v && /^(experiment|optimization)-/.test(v),
        ),
    ),
  ];
  const rows = data.outputs.filter(
    (o) =>
      (!group || kind(o) === group) &&
      (!date || day(o) === date) &&
      (!batch || o.batch === batch) &&
      [o.name, o.path, o.batch, o.template]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  return (
    <div className="si-body">
      <p>
        {l(
          "按作业查找结果文件。打开目录查看文件，进入运行记录查看参数、耗时和日志。",
          "Find output files by job. Open a folder for files or a run for settings, timing and logs.",
        )}
      </p>
      <div className="si-filters">
        <input
          type="search"
          aria-label={l("搜索作业输出", "Search outputs")}
          placeholder={l("作业名、路径或模板", "Job, path or template")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <GlassSelect
          aria-label={l("输出类型", "Output type")}
          value={group}
          onChange={(v) => {
            setGroup(v);
            setBatch("");
          }}
          options={[
            { value: "", label: l("全部类型", "All types") },
            ...Object.entries(groups).map(([value, label]) => ({
              value,
              label,
            })),
          ]}
        />
        <GlassSelect
          aria-label={l("输出日期", "Output date")}
          value={date}
          onChange={setDate}
          options={[
            { value: "", label: l("全部日期", "All dates") },
            ...dates.map((value) => ({ value, label: value + " UTC" })),
          ]}
        />
        {!!batches.length && (
          <GlassSelect
            aria-label={l("批次", "Batch")}
            value={batch}
            onChange={(v) => {
              setBatch(v);
              setGroup("");
            }}
            options={[
              { value: "", label: l("全部批次", "All batches") },
              ...batches.map((value, i) => ({
                value,
                label:
                  (value.startsWith("experiment-")
                    ? groups.experiments
                    : groups.optimizations) +
                  " " +
                  (i + 1) +
                  " · " +
                  data.outputs.find((o) => o.batch === value)?.name,
              })),
            ]}
          />
        )}
      </div>
      {!rows.length && (
        <p className="si-empty">
          {l("没有匹配的输出记录。", "No matching outputs.")}
        </p>
      )}
      {rows.map((o) => {
        const state = data.availability[o.path];
        return (
          <div className="si-output" key={o.id || o.path}>
            <div>
              <b title={o.path}>{o.name || o.path.split("/").pop()}</b>
              <small>
                {groups[kind(o)]} · {day(o) || "—"}{" "}
                {o.path
                  .match(/\/([0-9]{2})([0-9]{2})([0-9]{2})-/)
                  ?.slice(1)
                  .join(":")}{" "}
                {day(o) ? "UTC" : ""} {o.id ? "" : " · " + status("UNLINKED")}
              </small>
            </div>
            <span>
              {state === "PRESENT"
                ? bytes(data.sizes[o.path]?.space)
                : !o.ended && o.id
                  ? l("运行中", "In progress")
                  : status(state)}
            </span>
            <div>
              {state === "PRESENT" &&
                data.sizes[o.path]?.directories > 0 &&
                /^(outputs|runs)(\/[a-zA-Z0-9_-]+)+$/.test(o.path) && (
                  <button className="more" onClick={() => browse(o.path)}>
                    <FolderOpen size={15} />
                    {l("打开目录", "Browse")}
                  </button>
                )}
              {o.id && (
                <button className="more" onClick={() => openRun(o.id!)}>
                  {l("运行记录", "View run")}
                  <ArrowUpRight size={14} />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
export function StorageInventory({ binding, back, browse, openRun }: Props) {
  const [data, setData] = useState<Snapshot>(),
    [error, setError] = useState(""),
    [version, reload] = useState(0),
    [loading, setLoading] = useState(true);
  const [tab, choose] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    // The server permits one scan at a time. Retry only explicit contention
    // on this read-only endpoint, and never after leaving this workspace.
    const backoff = [450, 1100, 2200];
    let timer: number;
    async function scan(attempt = 0) {
      try {
        const snapshot = await api<Snapshot>("/storage", "GET", undefined, binding);
        if (live) setData(snapshot);
      } catch (e) {
        if (!live) return;
        if (e instanceof Error && e.message === "CLIENT_BUSY" && attempt < backoff.length) {
          timer = window.setTimeout(() => void scan(attempt + 1), backoff[attempt]);
          return;
        }
        setError(problem(e));
      }
      if (live) setLoading(false);
    }
    timer = window.setTimeout(() => void scan(), 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [binding.checked, version]);
  const reviews = data?.temporary.filter(attention).length ?? 0;
  return (
    <section className="panel studio live-work file-hub si" data-glass=".57">
      <header className="fh-toolbar">
        <h2>
          <ChartPie size={21} />
          {l("存储用量", "Storage usage")}
        </h2>
        <div className="fh-tools">
          <button className="soft storage-entry" onClick={back}>
            <ChevronLeft size={15} />
            {l("返回文件", "Back to files")}
          </button>
          <button
            className="soft"
            aria-label={l("刷新存储用量", "Refresh storage")}
            disabled={loading}
            onClick={() => reload((x) => x + 1)}
          >
            <RefreshCw size={15} className={loading ? "busy-icon" : ""} />
          </button>
        </div>
      </header>
      <div className="si-where">
        <details>
          <summary>{l("工作目录","Workspace")}</summary>
          <code>{binding.fs}{binding.target.root}</code>
          <CopyButton value={binding.fs + binding.target.root} label={l("复制工作目录","Copy workspace path")} />
          {data?.sizes["."] && <div>{[
            [l("空间配额","Space quota"),data.sizes["."].spaceQuota],
            [l("数量配额","Name quota"),data.sizes["."].namesQuota],
          ].map(([label,total],i) => <div key={label}>{label} · {typeof total !== "number" ? l("未知","Unknown") :
            total < 0 ? l("未设置","Not set") : i ? count(total) : bytes(total)}</div>)}</div>}
        </details>
        <span>
          <ShieldCheck size={15} />
          {l("只读", "Read only")} ·{" "}
          {loading
            ? l("正在读取…", "Scanning…")
            : data
              ? localStamp(data.at)
              : "—"}
        </span>
      </div>
      {error && (
        <p role="alert">
          {data &&
            l(
              "刷新失败，以下为上次结果。",
              "Refresh failed. Showing the last scan. ",
            )}
          {error}
        </p>
      )}
      {!data && loading && (
        <p className="si-empty" role="status">
          {l(
            "正在读取 HDFS 空间和工作区记录…",
            "Reading HDFS summaries and workspace records…",
          )}
        </p>
      )}
      {data && (
        <>
          <Summary data={data} />
          {Object.keys(data.issues).length > 0 && (
            <details className="si-warning">
              <summary>
                <CircleAlert size={16} />
                {l("部分信息未能完整读取", "Partial inventory")}
              </summary>
              {Object.entries(data.issues).map(([k, v]) => (
                <p key={k}>
                  {k} · {status(v)}
                </p>
              ))}
            </details>
          )}
          <div className="fh-switch si-tabs">
            {[
              l("目录用量", "By folder"),
              l("临时文件", "Temp files"),
              l("作业结果", "Results"),
            ].map((title, i) => (
              <button
                key={i}
                aria-pressed={tab === i}
                onClick={() => choose(i)}
              >
                {title}
                {i === 1 && reviews > 0 ? (
                  <b>
                    {reviews}
                    <span> {l("项需检查", "to check")}</span>
                  </b>
                ) : null}
              </button>
            ))}
          </div>
          {tab === 0 ? (
            <Details data={data} />
          ) : tab === 1 ? (
            <Temporary data={data} openRun={openRun} />
          ) : (
            <Outputs
              key={data.at}
              data={data}
              browse={browse}
              openRun={openRun}
            />
          )}
        </>
      )}
    </section>
  );
}
