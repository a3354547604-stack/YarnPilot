import { GlassSelect } from "./GlassSelect";
import { useState, useEffect, useRef } from "react";
import {
  Database,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import {
  api,
  problem,
  say as l,
  localStamp as stamp,
  type Binding,
} from "./work";
import { roundId } from "./ExperimentGroups";
import { templates, type Template } from "./templates";
import { t } from "./locale";
import "./hbase.css";

type Config = {
  url: string;
  version: string;
  scope: string;
  paused: boolean;
  cluster: string;
};
type Probe = {
  version: string;
  jobs: string;
  samples: string;
  jobsReady: boolean;
  samplesReady: boolean;
};
type Source = { id: string; name: string; experiment: boolean; ended: number };
type Ticket = {
  id: string;
  state: string;
  issue: string;
  attempts: number;
  next: number;
  applications: number;
  samples: number;
  verifiedAt: number;
};
type Status = { config: Config | null; sources: Source[]; tickets: Ticket[] };

export function ExperimentArchiveLink({
  id,
  cluster,
}: {
  id: string;
  cluster: string;
}) {
  const [match, setMatch] = useState<{
    id: string;
    cluster: string;
    verified: boolean;
  }>();
  useEffect(() => {
    let gone = false;
    void api<Status>("/hbase")
      .then(({ config, sources, tickets }) => {
        if (
          gone ||
          config?.cluster !== cluster ||
          !sources.some((s) => s.id === id && s.experiment)
        )
          return;
        setMatch({
          id,
          cluster,
          verified: tickets.some((t) => t.id === id && t.state === "VERIFIED"),
        });
      })
      .catch(() => {
        if (!gone) setMatch(undefined);
      });
    return () => {
      gone = true;
    };
  }, [id, cluster]);
  if (match?.id !== id || match.cluster !== cluster) return null;
  return (
    <a
      className="more"
      href={"?archive=" + encodeURIComponent(id) + "#metrics"}
    >
      {match.verified
        ? l("核对 HBase 指标", "Check HBase metrics")
        : l("查看 HBase 同步状态", "View HBase sync status")}
      <ArrowRight size={14} />
    </a>
  );
}
type Row = { key: string; version: number; cells: Record<string, string> };
type Page = { rows: Row[]; truncated: boolean };
type Detail = { row: Row; verification: "MATCH" | "MISMATCH" | "UNKNOWN" };

const templateLabel = (id: string) =>
  Object.hasOwn(templates, id) ? t(templates[id as Template].label) : id;
type SyncAction = "check" | "config" | "pause" | "resume" | "queue";

// Give feedback before a network round trip. The server validates the URL again.
function gatewayRoot(input: string) {
  if (!/^https?:\/\/[^\s/?#@\\]+\/?$/i.test(input) || input.length > 512)
    return false;
  try {
    const url = new URL(input);
    return !!url.hostname && url.port !== "0" && !/:\/?$/.test(input);
  } catch {
    return false;
  }
}
function dateInput(offset: number, anchor = Date.now()) {
  const d = new Date(anchor);
  d.setDate(d.getDate() + offset);
  d.setHours(0, 0, 0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function state(t: Ticket) {
  switch (t.state) {
    case "VERIFIED":
      return l("已核验", "Verified");
    case "RETRY":
      return l("待重试", "Retrying");
    case "SENDING":
      return l("写入中", "Writing");
    default:
      return l("待同步", "Pending");
  }
}

export function HBasePanel({ binding, manage = false, changeView, back }: {
  binding: Binding; manage?: boolean; changeView: (id: string) => void; back?: () => void;
}) {
  const [data, setData] = useState<Status>();
  const [issue, setIssue] = useState("");
  const [offline, setOffline] = useState("");
  const [pending, setPending] = useState<SyncAction>();
  const busy = !!pending;
  const [input, setInput] = useState<string>();
  const [probe, setProbe] = useState<Probe>();
  const [selected, setSelected] = useState(
    () => new URLSearchParams(location.search).get("archive") ?? "",
  );
  function select(id: string) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("archive", id);
    else url.searchParams.delete("archive");
    history.replaceState(history.state, "", url);
    setSelected(id);
    setIssue("");
  }
  const [edit, setEdit] = useState(false);
  const sequence = useRef(0);
  async function refresh() {
    const n = ++sequence.current;
    try {
      const status = await api<Status>("/hbase");
      if (n === sequence.current) {
        setOffline("");
        setData(status);
      }
    } catch (e) {
      if (n === sequence.current) setOffline(problem(e));
    }
  }
  useEffect(() => {
    void refresh();
    const id = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 3500);
    return () => {
      clearInterval(id);
      sequence.current++;
    };
  }, []);
  const config = data?.config;
  const url = input ?? config?.url ?? "";
  const valid = gatewayRoot(url.trim());
  const all = data?.tickets ?? [];
  const done = all.filter((t) => t.state === "VERIFIED");
  const sources = data?.sources ?? [];
  const source = sources.find((s) => s.id === selected);
  const ticket = all.find((t) => t.id === source?.id);
  async function action(op: SyncAction) {
    if (
      busy ||
      (op === "check" && !valid) ||
      (op === "config" && (!valid || !probe))
    )
      return;
    setIssue("");
    setPending(op);
    try {
      const result = await api<Probe>(
        "/hbase/" + op,
        op === "config" ? "PUT" : "POST",
        op === "config" || op === "check"
          ? { url: url.trim() }
          : { scope: config?.scope, id: source?.id },
        binding,
      );
      if (op === "check") setProbe(result);
      if (op === "config") {
        setEdit(false);
        setInput(undefined);
        setProbe(undefined);
      }
      if (op === "queue" && source) select(source.id);
      await refresh();
    } catch (e) {
      setIssue(problem(e));
      setProbe(undefined);
    } finally {
      setPending(undefined);
    }
  }
  const returnButton = manage && <button className="more" onClick={back}>{l("返回设置","Back to settings")}</button>;
  if (!data)
    return (
      <section className="panel studio" data-glass=".56">
        {returnButton}
        {offline ? (
          <>
            <p role="alert">{offline}</p>
            <button className="soft" onClick={() => void refresh()}>
              {l("重新读取同步状态", "Retry status")}
            </button>
          </>
        ) : (
          <p role="status">{l("正在读取同步记录…", "Loading sync history…")}</p>
        )}
      </section>
    );
  if (!manage && !config) return (
    <section className="panel studio hb-setup" data-glass=".56">
      <div className="row">
        <h2>{l("历史指标","Historical metrics")}</h2>
        <small>{offline ? l("状态未知","Status unknown") : l("未配置","Not configured")}</small>
      </div>
      {offline ? <p role="alert">{offline}</p> : <p>{l(
        "启用 HBase 同步后，可按时间或应用 ID 查询已归档的指标。平时查看作业耗时和结果，直接打开运行记录即可。",
        "Enable HBase sync to look up archived metrics by time or application ID. Job history already includes timings and results.")}</p>}
      <div className="hb-actions">
        <a className="soft" href="?#runs">{l("查看运行记录","View run history")}</a>
        <button className="more" onClick={()=>changeView("")}>{l("前往同步设置","Open sync settings")}</button>
      </div>
    </section>
  );
  const setup = (
    <form
      className="hb-connect"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void action("check");
      }}
    >
      <p>
        {l(
          "启用后，YarnPilot 会将新完成的作业和实验指标写入 HBase，方便按时间或应用 ID 查询。历史记录可按需补写。",
          "Sync metrics from newly completed jobs and experiments to HBase for lookup by time or application ID. You can sync older records separately.",
        )}
      </p>
      <div className="studio-controls vertical">
        <label>
          {l("网关地址", "Gateway URL")}
          <input
            type="url"
            autoComplete="off"
            spellCheck={false}
            value={url}
            aria-invalid={!!url.trim() && !valid}
            aria-describedby="hb-url-note"
            placeholder="https://hbase.example.org"
            disabled={busy}
            onChange={(e) => {
              setInput(e.target.value);
              setProbe(undefined);
              setIssue("");
            }}
          />
        </label>
        <small
          id="hb-url-note"
          role={url.trim() && !valid ? "alert" : undefined}
        >
          {url.trim() && !valid
            ? problem(Error("HB_URL"))
            : l(
                "填写可信的 HBase 2.x REST 网关根地址。检查连接只读取版本和表状态。",
                "Use a trusted HBase 2.x REST gateway. Checking reads the version and table status only.",
              )}
        </small>
      </div>
      {probe && (
        <div className="hb-probe choice-summary" role="status">
          <strong>
            HBase {probe.version} · {l("连接成功", "Connected")}
          </strong>
          {[probe.jobs, probe.samples].map((name, i) => (
            <div className="row" key={name}>
              <code>{name}</code>
              {(i ? probe.samplesReady : probe.jobsReady)
                ? l("就绪", "Ready")
                : l("待创建", "Missing")}
            </div>
          ))}
          {(!probe.jobsReady || !probe.samplesReady) && (
            <small>
              {l(
                "确认启用后会创建缺少的专用表。",
                "Enabling sync creates the missing tables.",
              )}
            </small>
          )}
        </div>
      )}
      <div className="hb-actions">
        <button
          type="submit"
          className={probe ? "soft" : "primary"}
          disabled={!valid || busy}
        >
          {pending === "check"
            ? l("正在检查…", "Checking…")
            : l("检查连接", "Check connection")}
        </button>
        {probe && (
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => action("config")}
          >
            {pending === "config"
              ? l("正在启用…", "Enabling…")
              : l("确认启用同步", "Enable sync")}
          </button>
        )}
      </div>
    </form>
  );
  return (
    <div className={"live-work hb" + (!manage && config ? " studio-grid" : " hb-setup")}>
      <section className="panel studio" data-glass=".56">
        {returnButton}
        <div className="row">
          <h2>
            <Database size={20} /> {manage ? l("HBase 同步设置", "HBase sync settings") : l("历史指标","Historical metrics")}
          </h2>
          {offline ? (
            <span className="badge amber">
              {l("状态未知", "Status unknown")}
            </span>
          ) : config ? (
            <span
              className={
                "badge " +
                (config.paused || all.some((t) => t.issue) ? "amber" : "green")
              }
            >
              {config.paused
                ? l("已暂停", "Paused")
                : all.some((t) => t.issue)
                  ? l("等待重试", "Retrying")
                  : l("已启用", "Enabled")}
            </span>
          ) : (
            <small>{l("未配置", "Not configured")}</small>
          )}
        </div>
        {(issue || offline) && <p role="alert">{offline || issue}</p>}
        {!config ? (
          setup
        ) : (
          <>
            {manage && <>
            <p>
              {config.url} · {config.version}
            </p>
            <div className="hb-stats">
              {[
                [
                  l("应用行", "App rows"),
                  done.reduce((a, t) => a + t.applications, 0),
                ],
                [
                  l("采样行", "Samples"),
                  done.reduce((a, t) => a + t.samples, 0),
                ],
                [l("待核验", "Pending"), all.length - done.length],
              ].map(([label, n]) => (
                <div key={label}>
                  <strong>{n}</strong>
                  <small>{label}</small>
                </div>
              ))}
            </div>
            <small>
              {l(
                "本机同步记录，仅统计已核验的行。",
                "Local sync history. Row totals count verified writes only.",
              )}
            </small>
            <div className="hb-actions">
              <button
                className="soft"
                disabled={busy}
                onClick={() => action(config.paused ? "resume" : "pause")}
              >
                {config.paused ? <Play size={15} /> : <Pause size={15} />}
                {config.paused
                  ? l("恢复同步", "Resume sync")
                  : l("暂停同步", "Pause sync")}
              </button>
              <button
                className="more"
                aria-expanded={edit}
                disabled={busy}
                onClick={() => {
                  setEdit(!edit);
                  setIssue("");
                  setProbe(undefined);
                  setInput(undefined);
                }}
              >
                {edit ? l("收起", "Close") : l("连接设置", "Connection")}
              </button>
            </div>
            {edit && setup}
            </>}
            <div className="hb-actions">
              <button className="more" onClick={()=>changeView(selected)}>
                {manage ? l("查看历史指标","View historical metrics") : l("管理同步","Manage sync")}
                <ArrowRight size={15} />
              </button>
            </div>
            <h3>{manage ? l("同步记录", "Sync history") : l("选择记录","Select a record")}</h3>
            {selected && !source && (
              <p role="alert">
                {l(
                  "当前集群找不到这条记录。",
                  "Record not found in this cluster.",
                )}
              </p>
            )}
            {sources.length ? (
              <>
                <div className="studio-controls vertical">
                  <label>
                    {l(
                      "已结束的实验或单次作业",
                      "Completed experiments and runs",
                    )}
                    <GlassSelect
                      value={selected}
                      placeholder={l("请重新选择记录", "Reselect record")}
                      onChange={select}
                      options={[
                        {
                          value: "",
                          label: manage ? l("全部记录","All records") : l(
                            "全部记录 · 按时间查询",
                            "All records · time range",
                          ),
                        },
                        ...sources.map((s) => ({
                          value: s.id,
                          label:
                            s.name +
                            " · " +
                            stamp(s.ended).replace(/:\d{2}$/, ""),
                        })),
                      ]}
                    />
                  </label>
                </div>
                {source && (
                  <div className="hb-actions">
                    {manage && <button
                      className="soft"
                      disabled={
                        busy ||
                        ticket?.state === "PENDING" ||
                        ticket?.state === "SENDING"
                      }
                      onClick={() => action("queue")}
                    >
                      <RefreshCw size={14} />
                      {!ticket
                        ? l("加入同步队列", "Queue sync")
                        : ticket.state === "VERIFIED"
                          ? l("重新写入并核验", "Replay and verify")
                          : ticket.state === "RETRY"
                            ? l("立即重试", "Retry now")
                            : state(ticket)}
                    </button>}
                    {source.experiment && (
                      <a
                        className="more"
                        href={"?experiment=" + source.id + "#experiments"}
                      >
                        {l("查看实验", "Experiment")}
                        <ArrowRight size={14} />
                      </a>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p>
                {l(
                  "还没有关联 YARN 应用的已完成记录。",
                  "No finished runs with YARN apps yet.",
                )}
              </p>
            )}
            <div className="hb-log">
              {all.map((t) => (
                <button
                  key={t.id}
                  aria-pressed={t.id === selected}
                  onClick={() => select(t.id)}
                >
                  <span className="row">
                    <b>{sources.find((s) => s.id === t.id)?.name ?? t.id}</b>
                    <small>{state(t)}</small>
                  </span>
                  <small>
                    {t.verifiedAt
                      ? stamp(t.verifiedAt) +
                        " · " +
                        t.applications +
                        l(" 应用 / ", " apps / ") +
                        t.samples +
                        l(" 采样", " samples")
                      : t.issue
                        ? problem(Error(t.issue)) +
                          " · " +
                          l("下次重试 ", "Retry ") +
                          stamp(t.next)
                        : l("已尝试 ", "Attempts ") + t.attempts}
                  </small>
                </button>
              ))}
            </div>
          </>
        )}
      </section>
      {!manage && config && (
        <Query
          key={config.scope + ":" + selected}
          config={config}
          selected={selected}
          source={source}
          ticket={source ? ticket : undefined}
          clear={() => select("")}
          revision={done.reduce(
            (latest, t) => Math.max(t.verifiedAt, latest),
            0,
          )}
          latest={sources.find((s) => done.some((t) => t.id === s.id))?.ended}
        />
      )}
    </div>
  );
}
function Query({
  config,
  selected,
  source,
  ticket,
  clear,
  revision,
  latest,
}: {
  config: Config;
  selected: string;
  source?: Source;
  ticket?: Ticket;
  clear: () => void;
  revision: number;
  latest?: number;
}) {
  const [type, setType] = useState("MR");
  const [from, setFrom] = useState(() => dateInput(-1, latest));
  const [to, setTo] = useState(() => dateInput(1));
  const [result, setResult] = useState<Page>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key, setKey] = useState("");
  const [detail, setDetail] = useState<Detail>();
  const request = useRef(0);
  const path = "/hbase/applications?scope=" + config.scope;
  const ready = ticket?.state === "VERIFIED";
  const version = selected ? (ticket?.verifiedAt ?? 0) : 0;
  const [readAt, setReadAt] = useState(revision);
  async function run(command: "scan" | "get", value = key) {
    const seq = ++request.current;
    setBusy(true);
    setError("");
    setDetail(undefined);
    try {
      if (command === "scan") {
        setResult(undefined);
        setKey("");
        setReadAt(revision);
        if (selected) {
          if (!ready) return;
          const data = await api<Page>(
            "/hbase/sources/" +
              encodeURIComponent(selected) +
              "?scope=" +
              config.scope,
          );
          if (request.current === seq) setResult(data);
          return;
        }
        const a = Date.parse(from),
          b = Date.parse(to);
        if (!(a < b)) throw Error("HB_RANGE");
        const data = await api<Page>(
          path + "&jobType=" + type + "&from=" + a + "&to=" + b,
        );
        if (request.current === seq) setResult(data);
      } else {
        setKey(value.trim());
        const d = await api<Detail>(
          "/hbase/application?scope=" +
            config.scope +
            "&key=" +
            encodeURIComponent(value.trim()),
        );
        if (request.current === seq) setDetail(d);
      }
    } catch (e) {
      if (request.current === seq) setError(problem(e));
    } finally {
      if (request.current === seq) setBusy(false);
    }
  }
  useEffect(() => {
    void run("scan");
    return () => {
      request.current++;
    };
  }, [version]);
  function invalidate() {
    setResult(undefined);
    setError("");
    setDetail(undefined);
    setKey("");
  }
  return (
    <section className="panel studio" data-glass=".56">
      <div className="row">
        <h2>{l("应用指标", "Application metrics")}</h2>
        {selected ? (
          <button className="soft" onClick={clear}>
            {l("按时间查询", "Search by time")}
          </button>
        ) : (
          <span className="badge blue">HBase</span>
        )}
      </div>
      {selected ? (
        <div className="hb-scope">
          <div className="row">
            <b>{source?.name ?? l("找不到此记录", "Record not found")}</b>
            {ready && (
              <button
                className="more"
                disabled={busy}
                onClick={() => run("scan")}
              >
                <RefreshCw size={14} />
                {l("刷新本次指标", "Refresh record")}
              </button>
            )}
          </div>
          {source && (
            <small>
              {source.experiment
                ? l("本次实验", "This experiment")
                : l("单次作业", "Single job")}{" "}
              · {stamp(source.ended)} ·{" "}
              {ready
                ? l("按完整行键读取 HBase", "HBase read by row key")
                : ticket
                  ? state(ticket)
                  : l(
                      "未同步，可到同步设置中补写这条记录。",
                      "Not synced. Open sync settings to queue this record.",
                    )}
            </small>
          )}
          {result && (
            <div className="hb-types">
              {[
                ["MR", "MapReduce"],
                ["HIVE", "Hive"],
              ].map(([type, label]) => (
                <span key={type}>
                  {label}{" "}
                  <b>
                    {
                      result.rows.filter(
                        (r) => r.cells["meta:job_type"] === type,
                      ).length
                    }
                  </b>
                </span>
              ))}
              <span className="badge green">
                {l("全部行与快照一致", "All rows match")}
              </span>
            </div>
          )}
        </div>
      ) : (
        <>
          <p>
            {l(
              "按平台提交时间筛选，使用本地时区。",
              "Filter by platform submission in local time.",
            )}
          </p>
          <form
            className="studio-controls hb-filters"
            onSubmit={(e) => {
              e.preventDefault();
              void run("scan");
            }}
          >
            <label>
              {l("作业类型", "Job type")}
              <GlassSelect
                value={type}
                disabled={busy}
                onChange={(type) => {
                  setType(type);
                  invalidate();
                }}
                options={[
                  { value: "MR", label: "MapReduce" },
                  { value: "HIVE", label: "Hive" },
                ]}
              />
            </label>
            <label>
              {l("开始（含）", "From (inclusive)")}
              <input
                required
                disabled={busy}
                type="datetime-local"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  invalidate();
                }}
              />
            </label>
            <label>
              {l("截止（不含）", "To (exclusive)")}
              <input
                required
                disabled={busy}
                type="datetime-local"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value);
                  invalidate();
                }}
              />
            </label>
            <button className="primary" disabled={busy}>
              <Search size={15} />
              {l("查询", "Scan")}
            </button>
          </form>
          {revision > readAt && (
            <p role="status">
              {l(
                "有新记录完成同步，请重新查询。",
                "New sync completed. Run the query again to refresh.",
              )}
            </p>
          )}
        </>
      )}
      {result && (
        <>
          {result.rows.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>
                      {l("应用 ID / 提交时间", "Application / submitted")}
                    </th>
                    <th>{l("终态", "Result")}</th>
                    <th>{l("耗时", "Duration")}</th>
                    <th>{l("采样峰值", "Peak")} · MB / vCore</th>
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => {
                    const c = r.cells,
                      d = c["result:duration_ms"],
                      state = c["result:final_status"];
                    return (
                      <tr
                        key={r.key}
                        className={key === r.key ? "hb-current" : ""}
                      >
                        <td>
                          <button
                            disabled={busy}
                            className="hb-app"
                            onClick={() => run("get", r.key)}
                          >
                            {c["meta:app_id"]}
                          </button>
                          <small>
                            {stamp(Number(c["meta:submitted_ms"]))} ·{" "}
                            {templateLabel(c["meta:template"])}
                            {selected &&
                              c["meta:round"] &&
                              " · " + roundId(Number(c["meta:round"]))}
                          </small>
                        </td>
                        <td>
                          <span
                            className={
                              "badge " +
                              (state === "SUCCEEDED" ? "green" : "amber")
                            }
                          >
                            {state}
                          </span>
                        </td>
                        <td>
                          {d ? (Number(d) / 1000).toFixed(3) + " s" : "—"}
                        </td>
                        <td>
                          {c["resource:peak_allocated_mb"] ?? "—"} /{" "}
                          {c["resource:peak_vcores"] ?? "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{l("此范围内没有匹配的应用。", "No apps in this range.")}</p>
          )}
          <small>
            {result.truncated
              ? l(
                  "仅展示前 100 行，请缩短查询区间。",
                  "First 100 rows. Narrow the time range.",
                )
              : result.rows.length + l(" 行", " rows")}{" "}
            ·{" "}
            {l(
              "点击应用 ID 回读。耗时来自 YARN，缺失值用 — 表示。",
              "Select an app to read it back. YARN duration. Dash means unavailable.",
            )}
          </small>
        </>
      )}
      {(!selected || key) && (
        <form
          className="studio-controls hb-key"
          onSubmit={(e) => {
            e.preventDefault();
            void run("get");
          }}
        >
          <label>
            {l("完整行键", "Full row key")}
            <input
              placeholder="MR#…#application_…"
              required
              disabled={busy}
              readOnly={!!selected}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setDetail(undefined);
                setError("");
              }}
            />
          </label>
          <button className="soft" disabled={busy || !key.trim()}>
            <ShieldCheck size={16} />
            {l("回读核验", "Verify row")}
          </button>
        </form>
      )}
      {busy && (
        <small role="status">{l("正在访问 HBase…", "Contacting HBase…")}</small>
      )}
      {error && <p role="alert">{error}</p>}
      {detail && (
        <div className="hb-detail">
          <div className="row">
            <span
              className={
                "badge " + (detail.verification === "MATCH" ? "green" : "amber")
              }
            >
              {detail.verification === "MATCH"
                ? l("与本地快照一致", "Matches local snapshot")
                : detail.verification === "UNKNOWN"
                  ? l("无本地快照", "No local snapshot")
                  : l("与本地快照不一致", "Snapshot mismatch")}
            </span>
            <small>
              {l("时间版本", "Cell timestamp")} · {detail.row.version}
            </small>
          </div>
          <p>
            {l("累计资源量", "Resource totals")}　
            {detail.row.cells["resource:memory_seconds"] ?? "—"} MB·s　/　
            {detail.row.cells["resource:vcore_seconds"] ?? "—"} vCore·s
          </p>
          {detail.row.cells["resource:peak_issue"] && (
            <p>
              {l(
                "没有完整的 RUNNING 采样，无法确定资源峰值。",
                "Peak unavailable without complete RUNNING samples.",
              )}
            </p>
          )}
          {detail.row.cells["resource:counter_issue"] && (
            <p>
              {l(
                "未能取得完整的 YARN 累计资源量。",
                "YARN resource counters were incomplete.",
              )}
            </p>
          )}
          <details>
            <summary>
              {l("查看 HBase 原始列", "View HBase columns")} ·{" "}
              {Object.keys(detail.row.cells).length}
            </summary>
            {Object.entries(detail.row.cells).map(([k, v]) => (
              <div className="field" key={k}>
                <code>{k}</code>
                <code>{v}</code>
              </div>
            ))}
          </details>
        </div>
      )}
    </section>
  );
}
