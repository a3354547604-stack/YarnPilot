import { ChoiceTrack } from "./ChoiceTrack";
import { GlassSelect } from "./GlassSelect";
import { useState, useEffect, useRef } from "react";
import { api, say as l } from "./work";
import {
  type History,
  type Metric,
  type Reading,
  readings,
  nearest,
  staleSample,
  segments,
  stats,
} from "./resourceHistory";
import type { Experiment, Round } from "./Experiments";
import { templates } from "./templates";
import { t } from "./locale";
import "./resource-trace.css";

export function reason(key: string) {
  const codes: Record<string, [string, string]> = {
    NO_SAMPLES: ["没有采样记录", "No samples recorded"],
    WAITING: ["等待首个样本", "Waiting for first sample"],
    NOT_STARTED: ["本轮未启动", "Round not started"],
    QUEUE_MISSING: ["未找到目标队列", "Queue unavailable"],
    QUEUE_AMBIGUOUS: ["队列重名", "Ambiguous queue"],
    SOURCE_CHANGED: ["集群标识变化", "Cluster changed"],
    PARTIAL: ["部分指标未上报", "Partial reading"],
    TERMINAL: ["应用已结束", "Application ended"],
    NO_MATCH: ["未观测到匹配应用", "No matching application"],
    NOT_ACTIVE: ["作业不在采集范围", "Job not active"],
    DENIED: ["读取被拒绝", "Access denied"],
    TIMEOUT: ["采集超时", "Timed out"],
    UNREACHABLE: ["服务不可达", "Unreachable"],
    CLOCK_CHANGE: ["时钟变化", "Clock change"],
    CLOCK: ["时钟异常", "Invalid clock"],
    INVALID_RESPONSE: ["响应异常", "Malformed response"],
    EMPTY: ["响应为空", "Empty response"],
    HTTP_ERROR: ["服务响应异常", "HTTP error"],
  };
  return codes[key] ? l(...codes[key]) : key;
}
const seconds = (ms: number) => (ms / 1000).toFixed(1) + " s";
const clock = (ms: number | null) =>
  ms == null
    ? "—"
    : new Date(ms).toLocaleTimeString("en-GB", { hour12: false }) +
      "." +
      String(ms % 1000).padStart(3, "0");
const val = (v: number | undefined | null) =>
  v == null ? "—" : v.toLocaleString("en-US");
const letter = (i: number) => (i ? "B" : "A");

export type WindowRange = {
  low: number;
  high: number;
  cursor: number | null;
  move: (time: number) => void;
  zoom: (range: [number, number] | null) => void;
};
export function position(
  e: { clientX: number; currentTarget: Element },
  window: WindowRange,
) {
  const box = e.currentTarget.getBoundingClientRect();
  const f = Math.max(
    0,
    Math.min(1, (e.clientX - box.left) / Math.max(1, box.width)),
  );
  return Math.round(window.low + (window.high - window.low) * f);
}
export function Cursor({ view }: { view: WindowRange }) {
  return view.cursor === null ? null : (
    <span
      aria-hidden="true"
      className="resource-cursor"
      style={{
        left: ((view.cursor - view.low) / (view.high - view.low)) * 100 + "%",
      }}
    />
  );
}
export function useSamples(item: Experiment, pair: number, enabled = true) {
  const [data, setData] = useState<History[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const running = !!item.started && !item.ended;
  useEffect(() => {
    let disposed = false,
      timer = 0;
    async function refresh() {
      try {
        const rows = await Promise.all(
          [0, 1].map((i) =>
            api<History>(
              "/experiments/" + item.id + "/samples?round=" + (pair * 2 + i),
            ),
          ),
        );
        if (!disposed) {
          setData(rows);
          setError(false);
        }
      } catch {
        if (!disposed) setError(true);
      } finally {
        if (running && !disposed) timer = window.setTimeout(refresh, 2000);
      }
    }
    if (enabled && item.started) void refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [item.id, pair, running, attempt, enabled]);
  const current = enabled && data?.[0]?.experiment === item.id && data[0].round === pair * 2;
  return { data: current ? data : undefined, error, retry: () => setAttempt((a) => a + 1) };
}

function Plot({
  view,
  series,
  period,
  max,
  unit,
}: {
  view: WindowRange;
  series: Reading[][];
  period: number;
  max: number;
  unit: string;
}) {
  const drag = useRef<number | null>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const percent = (ms: number) =>
    ((ms - view.low) / (view.high - view.low)) * 100;
  const x = (r: Reading) => percent(r.ms) * 10;
  const y = (r: Reading) => 108 - ((r.value ?? 0) / max) * 98;
  const ticks = [
    ...new Set(series.flatMap((rows) => rows.map((row) => row.ms))),
  ].sort((a, b) => a - b);
  return (
    <div className="resource-grid">
      <div className="resource-ticks">
        <span>{val(max)}</span>
        <span>{unit}</span>
        <span>0</span>
      </div>
      <div
        className="resource-plot"
        role="slider"
        aria-label={l("资源读数光标", "Resource cursor")}
        tabIndex={0}
        aria-valuemin={view.low}
        aria-valuemax={view.high}
        aria-valuenow={view.cursor ?? view.low}
        aria-valuetext={seconds(view.cursor ?? view.low)}
        onKeyDown={(e) => {
          const now = view.cursor ?? view.low - 1;
          const jump: Record<string, number | undefined> = {
            Home: ticks.at(0),
            End: ticks.at(-1),
            ArrowRight: ticks.find((v) => v > now),
            ArrowLeft: ticks.findLast((v) => v < now),
          };
          if (e.key === "Escape") {
            view.zoom(null);
            return;
          }
          if (Object.hasOwn(jump, e.key)) {
            e.preventDefault();
            const v = jump[e.key];
            if (v !== undefined) view.move(v);
          }
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = position(e, view);
          view.move(drag.current);
        }}
        onPointerMove={(e) => {
          const ms = position(e, view);
          view.move(ms);
          if (drag.current !== null)
            setSelection([
              Math.min(drag.current, ms),
              Math.max(drag.current, ms),
            ]);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setSelection(null);
        }}
        onPointerUp={(e) => {
          if (drag.current === null) return;
          const a = drag.current,
            b = position(e, view);
          if (Math.abs(a - b) >= 2000)
            view.zoom([Math.min(a, b), Math.max(a, b)]);
          drag.current = null;
          setSelection(null);
        }}
      >
        <svg
          viewBox="0 0 1000 116"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {series.map((rows, i) => (
            <g key={i} className={"resource-" + letter(i)}>
              {segments(rows).map((part) => {
                const first = part[0],
                  last = part[part.length - 1];
                const d = part
                  .map((r, j) => (j ? "L" : "M") + x(r) + "," + y(r))
                  .join(" ");
                return (
                  <g key={first.point.id}>
                    <path
                      d={d + " L" + x(last) + ",108 L" + x(first) + ",108 Z"}
                      fill="currentColor"
                      opacity=".08"
                    />
                    <path
                      d={d + (part.length === 1 ? "h1" : "")}
                      stroke="currentColor"
                      strokeWidth={2.2}
                      vectorEffect="non-scaling-stroke"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </g>
                );
              })}
            </g>
          ))}
        </svg>
        {selection && (
          <span
            className="resource-brush"
            style={{
              left: percent(selection[0]) + "%",
              width: percent(selection[1]) - percent(selection[0]) + "%",
            }}
          />
        )}
        <Cursor view={view} />
      </div>
      <div className="resource-ticks">
        <span>
          {view.cursor === null ? l("读数", "Read") : seconds(view.cursor)}
        </span>
        {series.map((rows, i) => {
          const sample =
            view.cursor === null
              ? rows.at(-1)
              : nearest(rows, view.cursor, period);
          return (
            <b key={i} className={"resource-" + letter(i)}>
              {letter(i)}　{val(sample?.value)}
            </b>
          );
        })}
      </div>
    </div>
  );
}

function Evidence({
  rows,
  history,
  index,
  view,
}: {
  rows: Reading[];
  history: History;
  index: number;
  view: WindowRange;
}) {
  const [open, setOpen] = useState(false);
  const apps = new Map<
    string,
    { native: number | null; first: number | null; finished: number | null }
  >();
  for (const { point } of rows)
    for (const run of point.runs)
      for (const app of run.apps) {
        const previous = apps.get(app.id);
        apps.set(app.id, {
          native: app.started ?? previous?.native ?? null,
          first:
            previous?.first ??
            (app.state === "RUNNING" ? point.received : null),
          finished: app.finished ?? previous?.finished ?? null,
        });
      }
  const noData = history.reason
    ? reason(history.reason)
    : l("此区间无样本", "No samples in range");
  return (
    <details
      className="exp-details resource-evidence"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        {letter(index)} · {l("原始读数", "Readings")} ({rows.length})
      </summary>
      {open && (
        <>
          <small>
            {l(
              "本机观测时间与 YARN 原生时间均按浏览器时区显示。首次观测到运行中可能晚于实际启动。",
              "All times use the browser timezone. First observed RUNNING may lag the actual start.",
            )}
          </small>
          {Array.from(apps, ([id, a]) => (
            <small key={id}>
              {id}　YARN {clock(a.native)} → {clock(a.finished)}　
              {l("区间内首次观测 RUNNING ", "First RUNNING in range ")}
              {clock(a.first)}
            </small>
          ))}
          {rows.length ? (
            <div className="exp-load-grid" tabIndex={0}>
              <table>
                <thead>
                  <tr>
                    {[
                      l("相对时间", "Offset"),
                      l("采集开始", "Requested"),
                      l("响应结束", "Received"),
                      l("当前指标", "Selection"),
                      l("集群运行 / 排队", "Cluster active / pending"),
                      l("队列运行 / 排队", "Queue active / pending"),
                      l("状态与原因", "State and notes"),
                    ].map((x) => (
                      <th key={x}>{x}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.point.id}>
                      <td>
                        <button
                          className="more"
                          onClick={() => view.move(r.ms)}
                        >
                          {seconds(r.ms)}
                        </button>
                      </td>
                      <td>{clock(r.point.at)}</td>
                      <td>{clock(r.point.received)}</td>
                      <td>{val(r.value)}</td>
                      <td>
                        {val(r.point.cluster.running)} /{" "}
                        {val(r.point.cluster.pending)}
                      </td>
                      <td>
                        {val(r.point.queue.running)} /{" "}
                        {val(r.point.queue.pending)}
                      </td>
                      <td>
                        {[
                          r.gap ? l("时间断点", "Gap") : "",
                          r.clock ? l("时钟异常", "Clock warning") : "",
                          reason(r.reason),
                          ...r.apps.map((a) => a.id + " " + a.state),
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <small>{noData}</small>
          )}
        </>
      )}
    </details>
  );
}

export function ResourceTrace({
  samples,
  item,
  pair,
  rounds,
  view,
  zoomed,
}: {
  item: Experiment;
  pair: number;
  rounds: Round[];
  view: WindowRange;
  zoomed: boolean;
  samples: ReturnType<typeof useSamples>;
}) {
  const { data, error, retry } = samples;
  const [scope, setScope] = useState("cluster");
  const [metric, setMetric] = useState<Metric>("memoryMB");
  if (!data)
    return (
      <small>
        {error ? (
          <button className="more" onClick={retry}>
            {l("采样读取失败，重试", "Read failed. Retry")}
          </button>
        ) : (
          l("读取资源采样…", "Loading samples…")
        )}
      </small>
    );
  if (
    !error &&
    data.every((h) => h.reason === "NO_SAMPLES" || h.reason === "NOT_STARTED")
  )
    return (
      <p className="resource-empty">
        {l(
          "此组没有持续采样记录，仅显示原始作业时间。",
          "No continuous samples for this pair. Only the original job times are shown.",
        )}
      </p>
    );
  const all = data.map((h, i) => readings(h, rounds[i], scope, metric));
  const series = all.map((points) =>
    points.filter((r) => r.ms >= view.low && r.ms <= view.high),
  );
  const max = Math.max(1, ...series.flat().map((x) => x.value ?? 0));
  const live = data.some((h) => h.source === "live");
  const period = data[0].periodMs;
  const stale = data.some((h, i) => staleSample(h, rounds[i].start));
  const apps = [
    ...new Set(
      data.flatMap((h) =>
        h.points.flatMap((p) => p.runs.flatMap((r) => r.apps.map((a) => a.id))),
      ),
    ),
  ];
  const unit = metric === "memoryMB" ? "MB" : "vCores";
  return (
    <div className="resource-trace">
      <div className="resource-tools">
        <h3>{l("资源用量", "Resource usage")}</h3>
        <small>
          {live ? l("实时采集", "Live") : l("历史回放", "History")} ·{" "}
          {period / 1000} s
        </small>
        <GlassSelect
          aria-label={l("采样对象", "Resource scope")}
          value={scope}
          placeholder={l("请重新选择采样对象", "Reselect resource scope")}
          onChange={setScope}
          options={[
            { value: "cluster", label: l("整个集群", "Cluster") },
            { value: "queue", label: l("队列 ", "Queue ") + item.spec.queue },
            ...item.spec.tasks.map((tpl) => ({
              value: tpl.template,
              label: t(templates[tpl.template].label),
            })),
            ...apps.map((id) => ({ value: id, label: id })),
          ]}
        />
        <ChoiceTrack value={metric} label={l("资源指标", "Resource metric")}>
          {(["memoryMB", "vcores"] as const).map((m) => (
            <button
              key={m}
              aria-pressed={m === metric}
              onClick={() => setMetric(m)}
            >
              {m === "memoryMB" ? l("内存", "Memory") : "vCores"}
            </button>
          ))}
        </ChoiceTrack>
        {zoomed && (
          <button className="more" onClick={() => view.zoom(null)}>
            {l("恢复全程", "Reset range")}
          </button>
        )}
      </div>
      {error && (
        <button className="more" onClick={retry}>
          {l(
            "读取失败，保留上次采样。重试",
            "Update failed. Last samples retained. Retry",
          )}
        </button>
      )}
      {stale && (
        <small className="exp-late">
          {l("连续三个周期没有新读数。", "No fresh samples for three periods.")}
        </small>
      )}
      <Plot view={view} series={series} max={max} unit={unit} period={period} />
      <div className="resource-legend">
        {series.map((rows, i) => {
          const summary = stats(rows);
          const latest =
            view.cursor === null
              ? rows.at(-1)
              : nearest(rows, view.cursor, period);
          const notes = latest?.reason || data[i].reason;
          const gaps = rows.filter((x) => x.gap).length;
          return (
            <div key={i}>
              <b className={"resource-" + letter(i)}>
                {letter(i)}　{l("峰值 ", "Peak ")}
                {val(summary.peak)} {unit}
              </b>
              <small>
                {l("有效 ", "Valid ")}
                {summary.valid}/{rows.length}
                {summary.valid > 0 &&
                  " · " +
                    seconds(summary.first!) +
                    " – " +
                    seconds(summary.last!)}
                {gaps > 0 && " · " + gaps + l(" 处断点", " gaps")}
              </small>
              <small>
                {latest
                  ? clock(latest.point.at) +
                    " · " +
                    val(latest.value) +
                    " " +
                    unit
                  : notes
                    ? ""
                    : l("附近无采样", "No nearby sample")}{" "}
                {reason(notes)}
              </small>
            </div>
          );
        })}
      </div>
      {all.flat().some((r) => r.clock) && (
        <small className="exp-late">
          {l(
            "存在时钟异常，请核对原始时间。",
            "Clock anomaly. Check raw times.",
          )}
        </small>
      )}
      {data.some((h) => h.truncated) && (
        <small className="exp-late">
          {l(
            "每轮仅显示最近 1800 个采样。",
            "Limited to the latest 1800 samples per round.",
          )}
        </small>
      )}
      <small>
        {l(
          "拖动图表放大区间，方向键逐点查看。峰值仅统计所选范围内的有效采样，断点不补值。",
          "Drag to zoom. Use arrows to inspect samples. Peaks use valid readings in range. Gaps are not filled.",
        )}
      </small>
      {series.map((rows, i) => (
        <Evidence key={i} rows={rows} history={data[i]} index={i} view={view} />
      ))}
    </div>
  );
}
