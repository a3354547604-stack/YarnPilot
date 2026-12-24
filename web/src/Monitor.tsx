import { GlassSelect } from "./GlassSelect";
import { TideContext, TideSurface } from "./Tide";
import {
  useContext,
  type MouseEventHandler,
  type ReactNode,
  type CSSProperties,
} from "react";
import {
  Activity,
  ArrowRight,
  Box,
  ChevronRight,
  Cpu,
  Database,
  MemoryStick,
  Server,
  Search,
  X,
} from "lucide-react";
import {
  type Sample,
  type App,
  type Queue,
  type NodeInfo,
  states,
  percent,
  duration,
  time,
} from "./model";
import { t, statuses } from "./locale";
import { say as l } from "./work";
import { Trend } from "./Trend";
import { CopyButton } from "./CopyButton";

export type Detail =
  | { job: App }
  | { queue: Queue }
  | { node: NodeInfo }
  | { rows: Sample["history"] };
export type Filters = { queue?: string; state?: string; search?: string };
export type Actions = {
  go: (page: "applications" | "nodes" | "queues", filters?: Filters) => void;
  open: (trigger: HTMLElement, detail: Detail) => void;
};
export type Props = Actions & { s: Sample };

const show = (n: number | null | undefined) =>
  n == null ? "—" : String(+n.toFixed(3));
const engine = (name: string | null) =>
  name === "MAPREDUCE" ? "MapReduce" : (name ?? "—");
const gib = (v: number | null | undefined) =>
  v == null ? "—" : show(v / 1024);
const statusText = (state: string) =>
  Object.hasOwn(statuses, state)
    ? t(statuses[state as keyof typeof statuses])
    : state;
const appName = (app: App) => app.run?.name || app.name;
const health = (n: NodeInfo) =>
  n.report === "Healthy"
    ? t("Healthy")
    : n.report || t("Not reported by this cluster");
const nodeMemory = (n: NodeInfo) =>
  gib(n.memoryMiB) + " / " + gib(n.totalMiB) + " GiB";
const nodeCores = (n: NodeInfo) => show(n.cores) + " / " + show(n.totalCores);
function Status({ job }: { job: App }) {
  return (
    <span
      className={
        "badge " +
        (job.state === "RUNNING"
          ? "green"
          : job.state === "ACCEPTED"
            ? "amber"
            : ["FAILED", "KILLED"].includes(job.state)
              ? "red"
              : "blue")
      }
    >
      {statusText(job.state)}
    </span>
  );
}
function More({
  children,
  action,
}: {
  children: ReactNode;
  action: () => void;
}) {
  return (
    <button className="more" onClick={action}>
      {children}
      <ArrowRight size={15} />
    </button>
  );
}
function Listing({
  kind,
  title,
  head,
  rows,
  keys,
  extra,
  hint,
  empty,
}: {
  kind: "apps" | "nodes" | "queues";
  title: string;
  head: string[];
  rows: ReactNode[][];
  keys: string[];
  extra?: ReactNode;
  hint?: ReactNode;
  empty?: ReactNode;
}) {
  return (
    <section className="panel listing" data-list={kind} data-glass=".61">
      <div className="row">
        <h2>{title}</h2>
        {extra}
      </div>
      {hint}
      {rows.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                {head.map((label) => (
                  <th scope="col" key={label}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={keys[i]}>
                  {r.map((c, j) => (
                    <td key={j} data-label={head[j]}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="empty">{empty}</div>
      )}
    </section>
  );
}
export function Applications({
  s,
  go,
  open,
  compact = false,
  filter = {},
  set = () => {},
}: Props &
  (
    | { compact: true; filter?: never; set?: never }
    | { compact?: false; filter: Filters; set: (f: Filters) => void }
  )) {
  const filtered = Boolean(filter.search || filter.state || filter.queue);
  const query = filter.search?.toLowerCase().trim() || "";
  const queueNames = [
    ...new Set(
      [
        ...s.summary.queues.map((q) => q.name),
        ...s.applications.map((a) => a.queue),
        filter.queue,
      ].filter((q): q is string => !!q),
    ),
  ];
  const appStates = [
    ...new Set([
      ...states,
      ...s.applications.map((a) => a.state),
      ...(filter.state ? [filter.state] : []),
    ]),
  ];
  const jobs = compact
    ? s.applications.slice(0, 4)
    : s.applications.filter(
        (app) =>
          (!filter.queue || app.queue === filter.queue) &&
          (!filter.state || app.state === filter.state) &&
          [app.name, app.run?.name, app.id]
            .join(" ")
            .toLowerCase()
            .includes(query),
      );
  return (
    <>
      {!compact && (
        <section
          data-glass=".52"
          className="filters flex flex-wrap items-center gap-3"
        >
          <label className="find">
            <Search size={16} />
            <input
              type="search"
              aria-label={t("Search by name or ID")}
              value={filter.search || ""}
              placeholder={t("Search by name or ID")}
              onChange={(e) => set({ ...filter, search: e.target.value })}
            />
          </label>
          <GlassSelect
            aria-label={t("Queue")}
            value={filter.queue || ""}
            onChange={(queue) => set({ ...filter, queue })}
            options={[
              { value: "", label: t("All queues") },
              ...queueNames.map((q) => ({ value: q, label: q })),
            ]}
          />
          <GlassSelect
            aria-label={t("Status")}
            value={filter.state || ""}
            onChange={(state) => set({ ...filter, state })}
            options={[
              { value: "", label: t("All states") },
              ...appStates.map((st) => ({ value: st, label: statusText(st) })),
            ]}
          />
          <button
            disabled={!filtered}
            className="more"
            onClick={(e) => {
              set({});
              e.currentTarget
                .closest(".filters")
                ?.querySelector("input")
                ?.focus({ preventScroll: true });
            }}
          >
            {t("Clear filters")}
          </button>
        </section>
      )}
      <Listing
        kind="apps"
        title={
          compact
            ? t("Recent applications")
            : t("Applications") + (filtered ? "" : " · " + jobs.length)
        }
        extra={
          compact ? (
            <More action={() => go("applications")}>{t("View all")}</More>
          ) : filtered || s.applications.length >= 100 ? (
            <small>
              {filtered && (
                <>
                  {l("匹配", "Matched")} {jobs.length} / {s.applications.length}
                </>
              )}
              {s.applications.length >= 100 && (
                <>
                  {filtered && " · "}
                  {t("Up to 100 applications from YARN")}
                </>
              )}
            </small>
          ) : null
        }
        head={[
          t("Application"),
          t("Status"),
          t("Type"),
          t("Queue"),
          l("应用 ID", "Application ID"),
          t("Elapsed"),
        ]}
        empty={
          s.applications.length
            ? t("No matching applications")
            : t("No YARN applications")
        }
        keys={jobs.map((job) => job.id)}
        rows={jobs.map((job) => [
          <button
            className="app"
            onClick={(e) => open(e.currentTarget, { job })}
          >
            <span
              className={
                "appIcon " + (job.type === "Hive" ? "Hive" : "MapReduce")
              }
            >
              {job.type === "Hive" ? <Box size={16} /> : <Database size={15} />}
            </span>
            {appName(job)}
            <ChevronRight size={15} aria-hidden="true" />
          </button>,
          <Status job={job} />,
          engine(job.type),
          job.queue ?? "—",
          <code>{job.id}</code>,
          duration(job.elapsedMs),
        ])}
      />
    </>
  );
}
function Spark({ values }: { values: (number | null)[] }) {
  if (values.length < 2 || values.some((n) => n == null)) return null;
  const line = values
    .map((n, i) => (i * 94) / (values.length - 1) + "," + (36 - n! * 0.34))
    .join(" ");
  return (
    <svg className="spark" viewBox="-2 -2 98 42" aria-hidden="true">
      <polygon
        points={"0,38 " + line + " 94,38"}
        fill="var(--accent)"
        opacity=".1"
      />
      <polyline
        points={line}
        stroke="var(--accent)"
        strokeWidth="2.1"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}
function QueueBar({ queue }: { queue: Queue }) {
  const ratio = percent(queue.used, queue.limit);
  return ratio === null ? null : (
    <span className="queue-track" aria-hidden="true">
      <span
        style={{
          transform: `scaleX(${Math.max(0, Math.min(1, ratio / 100))})`,
        }}
      />
    </span>
  );
}
function TideMeter({
  amount,
  total,
}: {
  amount: number | null;
  total: number | null;
}) {
  const ratio = percent(amount, total);
  if (ratio === null) return null;
  return (
    <svg
      className="tide-meter"
      viewBox="0 0 44 44"
      fill="none"
      strokeWidth="4.2"
      aria-hidden="true"
    >
      <circle cx="22" cy="22" r="18" stroke="var(--track)" />
      <circle
        cx="22"
        cy="22"
        r="18"
        stroke="var(--accent)"
        strokeLinecap={ratio > 0 ? "round" : "butt"}
        pathLength="100"
        strokeDasharray="100"
        strokeDashoffset={100 - Math.min(100, Math.max(0, ratio))}
      />
    </svg>
  );
}
export function Overview(
  props: Props & { span: number; setSpan: (n: number) => void; dark: boolean },
) {
  const { s, go, open } = props;
  const { queues, used, cores, running, memory, cpu, activeNodes, totalNodes } =
    s.summary;
  const { enabled: tide } = useContext(TideContext);
  // A live list is capped at 100, so it cannot be the cluster-wide denominator.
  const totals = [totalNodes, null, cpu, memory];
  const countsDiffer =
    running != null &&
    running !== s.applications.filter((app) => app.state === "RUNNING").length;
  const metrics = [
    [
      Server,
      t("Active nodes"),
      activeNodes,
      "/ " + show(totalNodes),
      "green",
      null,
    ],
    [Activity, t("Running apps"), running, "", "indigo", null],
    [Cpu, t("Allocated vCores"), cores, "/ " + show(cpu), "blue", "cpu"],
    [
      MemoryStick,
      t("Allocated memory"),
      used,
      "/ " + show(memory) + " GiB",
      "aqua",
      "memory",
    ],
  ] as const;
  return (
    <>
      <div className="metrics">
        {metrics.map(([Icon, label, value, unit, color, key], i) => (
          <section
            key={i}
            className="metric"
            data-glass=".16"
            style={{ "--accent": "var(--" + color + ")" } as CSSProperties}
          >
            <TideSurface kind="meter" />
            <div className="metricName">
              <span className="symbol">
                <Icon size={18} />
              </span>
              {label}
            </div>
            <div className="metricValue">
              <strong>{show(value)}</strong>
              {unit}
              {tide ? (
                <TideMeter amount={value} total={totals[i]} />
              ) : key ? (
                <Spark values={s.history.slice(-15).map((p) => p[key])} />
              ) : (
                <div className="nodes">
                  {Array.from({ length: Math.min(8, value ?? 0) }, (_, j) => (
                    <i key={j} />
                  ))}
                </div>
              )}
            </div>
            <button
              className="cover"
              aria-label={label}
              onClick={(e) => {
                if (i === 0) go("nodes");
                else if (i === 1) go("applications", { state: "RUNNING" });
                else open(e.currentTarget, { rows: s.history });
              }}
            />
          </section>
        ))}
      </div>
      <div className="pair">
        <Trend
          history={s.history}
          dark={props.dark}
          cpu={cpu}
          memory={memory}
          span={props.span}
          setSpan={props.setSpan}
          showTable={(b, rows) => open(b, { rows })}
        />
        <section data-glass=".46" className="panel allocation">
          <TideSurface kind="panel" />
          <div className="row">
            <h2>{t("Queue memory")}</h2>
            <More action={() => go("queues")}>{t("Details")}</More>
          </div>
          <div className="capacity">
            <strong>
              {show(used)} <small>/ {show(memory)} GiB</small>
            </strong>
            <span>
              {t("Free")}{" "}
              {memory == null || used == null ? "—" : show(memory - used)} GiB
            </span>
          </div>
          {!tide && (
            <div className="strip">
              {Array.from({ length: 40 }, (_, i) => (
                <i
                  key={i}
                  style={
                    {
                      "--fill":
                        memory && i < ((queues[0]?.used ?? 0) * 40) / memory
                          ? "var(--aqua)"
                          : memory && i < ((used ?? 0) * 40) / memory
                            ? "var(--blue)"
                            : "var(--track)",
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          )}
          <div className="queueList">
            {!queues.length && t("No leaf queue data from this scheduler")}
            {queues.map((queue, i) => (
              <button
                key={queue.name}
                className="row"
                onClick={(e) => open(e.currentTarget, { queue })}
              >
                <span
                  className="queueName"
                  style={
                    {
                      "--dot": ["var(--aqua)", "var(--blue)", "var(--quiet)"][
                        i % 3
                      ],
                    } as CSSProperties
                  }
                >
                  {queue.name}
                </span>
                {(queue.waiting ?? 0) > 0 && (
                  <span className="wait">
                    {t("Waiting")} {queue.waiting}
                  </span>
                )}
                <span className="qty">
                  <b>{show(queue.used)}</b> / {show(queue.limit)} GiB{" "}
                  <ChevronRight size={14} />
                </span>
                {tide && <QueueBar queue={queue} />}
              </button>
            ))}
          </div>
        </section>
      </div>
      {countsDiffer && (
        <p role="status" className="sample-note">
          {t(
            "YARN's running count can differ from the RUNNING list during transitions or beyond 100 applications.",
          )}
        </p>
      )}
      <Applications {...props} compact />
    </>
  );
}
export function Nodes({ s, open }: Props) {
  return (
    <Listing
      kind="nodes"
      title={t("Workers") + " · " + s.nodes.length}
      empty={t("No workers reported")}
      head={[
        t("Node"),
        t("Status"),
        t("Allocated memory"),
        t("Allocated vCores"),
        t("Health report"),
      ]}
      keys={s.nodes.map((node) => node.name)}
      rows={s.nodes.map((node) => [
        <button
          className="app"
          onClick={(e) => open(e.currentTarget, { node })}
        >
          <Server size={16} />
          {node.name}
          <ChevronRight size={15} aria-hidden="true" />
        </button>,
        <span
          className={"badge " + (node.state === "RUNNING" ? "green" : "amber")}
        >
          {statusText(node.state)}
        </span>,
        nodeMemory(node),
        nodeCores(node),
        health(node),
      ])}
    />
  );
}
export function Queues({ s, open, go }: Props) {
  return (
    <Listing
      kind="queues"
      hint={<details className="queue-explain">
        <summary>{l("队列如何分配内存？","How is queue memory allocated?")}</summary>
        <p>{l("队列把作业分组，共享各节点提供的内存。保障内存是队列在集群中的资源份额，已分配是当前分给作业的用量。","Queues group jobs and share memory across nodes. Guaranteed memory is a share of the cluster. Allocated memory is currently assigned to jobs.")}</p>
        {s.summary.memory != null && <b>{l("集群可调度内存合计 ","Cluster schedulable memory ")}{show(s.summary.memory)} GiB</b>}
      </details>}
      title={t("Capacity and allocation") + " · " + s.summary.queues.length}
      empty={t("No leaf queue data from this scheduler")}
      head={[
        t("Queue"),
        t("Guaranteed memory"),
        t("Allocated"),
        t("Used"),
        t("Running"),
        t("Pending"),
        t("Applications"),
      ]}
      keys={s.summary.queues.map((queue) => queue.name)}
      rows={s.summary.queues.map((queue) => [
        <button
          className="app"
          onClick={(e) => open(e.currentTarget, { queue })}
        >
          {queue.name}
          <ChevronRight size={15} />
        </button>,
        show(queue.limit) + " GiB",
        show(queue.used) + " GiB",
        queue.used != null && queue.limit ? (
          <div className="usage">
            <progress value={queue.used} max={queue.limit} />
            {percent(queue.used, queue.limit)}%
          </div>
        ) : (
          "—"
        ),
        queue.running ? (
          <button
            className="wait running"
            onClick={() =>
              go("applications", { queue: queue.name, state: "RUNNING" })
            }
            aria-label={queue.name + " · " + t("Running") + " " + queue.running}
          >
            {queue.running}
          </button>
        ) : (
          show(queue.running)
        ),
        queue.waiting ? (
          <button
            aria-label={queue.name + " · " + t("Waiting") + " " + queue.waiting}
            className="wait"
            onClick={() =>
              go("applications", { queue: queue.name, state: "ACCEPTED" })
            }
          >
            {queue.waiting}
          </button>
        ) : (
          show(queue.waiting)
        ),
        <More action={() => go("applications", { queue: queue.name })}>
          {t("View applications")}
        </More>,
      ])}
    />
  );
}
export function DetailView({
  detail,
  go,
  close,
  stamp,
  clusterId,
  followRun,
}: {
  followRun?: MouseEventHandler<HTMLAnchorElement>;
  clusterId: string | null;
  detail: Detail;
  go: Actions["go"];
  close: () => void;
  stamp: string;
}) {
  const field = (name: string, value: ReactNode) => (
    <div className="row field">
      <span>{name}</span>
      <b>{value ?? "—"}</b>
    </div>
  );
  function body() {
    if ("queue" in detail) {
      const q = detail.queue;
      return (
        <>
          {field(t("Queue"), q.name)}
          {field(
            t("Allocated memory"),
            show(q.used) + " / " + show(q.limit) + " GiB",
          )}
          {q.used != null && !!q.limit && (
            <progress className="w-full" value={q.used} max={q.limit} />
          )}
          {field(t("Running apps"), q.running)}
          {field(t("Waiting applications"), q.waiting)}
          <div className="flex flex-wrap gap-3 mt-4">
            {(q.running ?? 0) > 0 && (
              <button
                className="soft"
                onClick={() =>
                  go("applications", { queue: q.name, state: "RUNNING" })
                }
              >
                {l("查看运行中的应用", "View running apps")}
                <ArrowRight size={15} />
              </button>
            )}
            {(q.waiting ?? 0) > 0 && (
              <button
                className="primary"
                onClick={() =>
                  go("applications", { queue: q.name, state: "ACCEPTED" })
                }
              >
                {t("View waiting")}
                <ArrowRight size={15} />
              </button>
            )}
            <button
              className="soft"
              onClick={() => go("applications", { queue: q.name })}
            >
              {t("View applications")}
            </button>
          </div>
        </>
      );
    }
    if ("job" in detail) {
      const a = detail.job;
      return (
        <>
          <p className="run-identifier">
            <code>{a.id}</code>
            <CopyButton
              value={a.id}
              label={l("复制应用 ID", "Copy application ID")}
            />
          </p>
          {field(t("Status"), <Status job={a} />)}
          {field(t("Queue"), a.queue)}
          {field(t("Type"), engine(a.type))}
          {field(t("Elapsed"), duration(a.elapsedMs))}
          {field(
            t("Progress"),
            a.progress == null ? "—" : show(a.progress) + "%",
          )}
          {field(
            t("Resource usage"),
            a.memoryMiB == null && a.cores == null
              ? t("Not reported by this cluster")
              : [
                  a.memoryMiB == null ? null : gib(a.memoryMiB) + " GiB",
                  a.cores == null ? null : show(a.cores) + " vCore",
                ]
                  .filter(Boolean)
                  .join(" · "),
          )}
          {a.state === "ACCEPTED" &&
            field(
              t("Requested memory"),
              a.requestedMiB == null
                ? t("Not reported by this cluster")
                : gib(a.requestedMiB) + " GiB",
            )}
          {a.run && (
            <>
              <div className="native-application">
                {l("YARN 原始名称", "YARN name")}
                <code>{a.name}</code>
              </div>
              {followRun && (
                <a
                  className="soft follow-run"
                  href={"?run=" + encodeURIComponent(a.run.id) + "#runs"}
                  onClick={followRun}
                >
                  {l("查看作业运行记录", "View job run")}{" "}
                  <ArrowRight size={15} />
                </a>
              )}
            </>
          )}
        </>
      );
    }
    if ("node" in detail) {
      const n = detail.node;
      return (
        <>
          {field(t("Status"), statusText(n.state))}
          {field(t("Health report"), health(n))}
          {field(t("Allocated memory"), nodeMemory(n))}
          {field(t("Allocated vCores"), nodeCores(n))}
        </>
      );
    }
    return (
      <div className="data-table scroll">
        <table>
          <thead>
            <tr>
              <th>{t("Time")}</th>
              <th>vCore</th>
              <th>{t("Memory")}</th>
            </tr>
          </thead>
          <tbody>
            {detail.rows.map((p) => (
              <tr key={p.at}>
                <td>{p.gap ? t("Sampling gap") : time(p.at)}</td>
                <td>{p.cpu == null ? "—" : p.cpu + "%"}</td>
                <td>{p.memory == null ? "—" : p.memory + "%"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <>
      <div className="row">
        <h2 id="detail-title">
          {"job" in detail
            ? appName(detail.job)
            : "node" in detail
              ? detail.node.name
              : "queue" in detail
                ? t("Queue details")
                : t("Resource allocation")}
        </h2>
        <button aria-label={t("Close")} onClick={close}>
          <X size={18} />
        </button>
      </div>
      {body()}
      <p className="sub">
        {l("采样快照", "Snapshot")}
        {clusterId && " · " + clusterId} · {time(stamp)} UTC+8
      </p>
    </>
  );
}
