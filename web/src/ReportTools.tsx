import { GlassSelect } from "./GlassSelect";
import { useState, useEffect, type ReactNode } from "react";
import {
  Check,
  Download,
  FileText,
  Columns2,
  Table2,
  FileJson,
  ChevronDown,
} from "lucide-react";
import { api, problem, say as l } from "./work";
import { i18n } from "./locale";
import type { Experiment } from "./Experiments";
import type { Report } from "./ExperimentAnalysis";
import { csv, prepare, shortId, type Bundle } from "./reportExport";
import {
  html,
  changeText,
  comparisonNote,
  conditionLabel,
} from "./reportDocument";
import "./report-tools.css";

const formats = {
  html: "text/html",
  csv: "text/csv",
  json: "application/json",
};
type Format = keyof typeof formats;
function download(bundle: Bundle, format: Format) {
  const body =
    format === "csv"
      ? csv(bundle)
      : format === "json"
        ? JSON.stringify(bundle, null, 2)
        : html(bundle, i18n.language === "en" ? "en" : "zh");
  const file = new Blob([body], { type: formats[format] + ";charset=utf-8" });
  const link = document.createElement("a");
  link.download =
    "YarnPilot-" +
    bundle.current.experiment +
    (bundle.reference ? "-vs-" + bundle.reference.experiment : "") +
    "." +
    format;
  link.href = URL.createObjectURL(file);
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
function Comparison({ bundle }: { bundle: Bundle }) {
  const d = bundle.comparison,
    base = bundle.reference,
    current = bundle.current;
  if (!d || !base) return null;
  const metrics = [
    l("A 整批", "A batch"),
    l("B 整批", "B batch"),
    l("B 关键作业完成时间", "B critical"),
  ];
  const times = (r: typeof base) =>
    [
      r.summary.total.serialMs,
      r.summary.total.parallelMs,
      r.summary.critical.parallelMs,
    ].map((x, i) => (
      <td key={i} data-metric={metrics[i]}>
        {x === null
          ? "—"
          : (x / 1000).toFixed(Number.isInteger(x) ? 3 : 4) + " s"}
      </td>
    ));
  return (
    <div className="rep-compare">
      <b>
        {l("变化项", "Changes")} ·{" "}
        {d.changes.map((k) => conditionLabel(k, l)).join(" / ") ||
          l("配置一致", "Same settings")}
      </b>
      <div
        className="exp-load-grid"
        role="region"
        aria-label={l("复跑对照表", "Comparison table")}
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th>{l("实验", "Experiment")}</th>
              <th>{l("并发上限", "Limit")}</th>
              <th>{l("关键作业时限", "Deadline")}</th>
              {metrics.map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[base, current].map((r, i) => (
              <tr key={i}>
                <td>
                  {i ? l("本次", "Current") : l("对照", "Reference")} ·{" "}
                  {r.experiment}
                </td>
                <td data-metric={l("并发上限", "Limit")}>
                  {r.conditions.limit}
                </td>
                <td data-metric={l("关键作业时限", "Deadline")}>
                  {r.conditions.deadlineSeconds == null
                    ? "—"
                    : r.conditions.deadlineSeconds + " s"}
                </td>
                {times(r)}
              </tr>
            ))}
            {d.comparable && (
              <tr>
                <td colSpan={3}>{l("本次耗时变化", "Time change")}</td>
                {[d.serialSavedMs, d.parallelSavedMs, d.criticalSavedMs].map(
                  (x, i) => (
                    <td key={i} data-metric={metrics[i]}>
                      {changeText(x, l)}
                    </td>
                  ),
                )}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <small>{comparisonNote(bundle, l)}</small>
    </div>
  );
}
export function ReportTools({
  item,
  data,
  history,
  children,
}: {
  item: Experiment;
  data: Report;
  history: Experiment[];
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(false);
  const [refId, setRefId] = useState("");
  const [other, setOther] = useState<Report>();
  const [failure, setFailure] = useState<Error>();
  const [attempt, retry] = useState(0);
  const [failedDownload, setFailedDownload] = useState(false);
  const [generated, setGenerated] = useState<{ format: Format }>();
  useEffect(() => {
    if (!generated) return;
    const timer = window.setTimeout(() => setGenerated(undefined), 3200);
    return () => clearTimeout(timer);
  }, [generated]);
  const options = history.filter((x) => x.id !== item.id && x.ended);
  const reference = options.find((o) => o.id === refId);
  useEffect(() => {
    if (!refId) return;
    let disposed = false;
    api<Report>("/experiments/" + refId + "/report")
      .then((r) => {
        if (!disposed) setOther(r);
      })
      .catch((e) => {
        if (!disposed)
          setFailure(e instanceof Error ? e : Error("REQUEST_FAILED"));
      });
    return () => {
      disposed = true;
    };
  }, [refId, attempt]);
  function choose(id: string) {
    setFailure(undefined);
    setOther(undefined);
    setRefId(id);
    setGenerated(undefined);
    setFailedDownload(false);
  }
  let bundle: Bundle | undefined;
  let invalid = false;
  if (opened && (!refId || (reference && other))) {
    try {
      bundle = prepare(
        { item, data },
        reference && other ? { item: reference, data: other } : undefined,
      );
    } catch {
      invalid = true;
    }
  }
  function save(format: Format) {
    if (!bundle) return;
    setFailedDownload(false);
    try {
      download(bundle, format);
      setGenerated({ format });
    } catch {
      setGenerated(undefined);
      setFailedDownload(true);
    }
  }
  return (
    <div className="rep-tools">
      <div className="rep-actions">
        {children}
        <button
          className="rep-open"
          aria-expanded={opened}
          aria-controls="report-options"
          onClick={() => setOpened((x) => !x)}
        >
          <Download size={15} />
          {l("导出与复跑对照", "Export & compare")}
          <ChevronDown size={15} />
        </button>
      </div>
      <div className="rep-options" id="report-options" hidden={!opened}>
        {opened && (
          <>
            <div className="rep-select">
              <label htmlFor="rep-select">
                <Columns2 size={16} />
                {l("对照实验", "Reference experiment")}
              </label>
              <GlassSelect
                id="rep-select"
                value={refId}
                placeholder={l(
                  "请重新选择对照实验",
                  "Reselect reference experiment",
                )}
                onChange={(id) => choose(id)}
                options={[
                  {
                    value: "",
                    label: l("仅导出本次实验", "Current experiment only"),
                  },
                  ...options.map((x) => ({
                    value: x.id,
                    label: x.spec.name + " · " + shortId(x.id),
                  })),
                ]}
              />
            </div>
            {refId && !reference && (
              <p role="alert">
                {l(
                  "对照实验已不可用，请重新选择。",
                  "Reference unavailable. Select again.",
                )}
              </p>
            )}
            {refId && reference && !failure && !other && (
              <small role="status">
                {l("正在读取对照记录…", "Loading reference…")}
              </small>
            )}
            {failure && (
              <p role="alert">
                {problem(failure)}{" "}
                <button
                  className="soft"
                  onClick={() => {
                    setFailure(undefined);
                    retry((a) => a + 1);
                  }}
                >
                  {l("重试", "Retry")}
                </button>
              </p>
            )}
            {invalid && (
              <p role="alert">
                {l(
                  "历史快照与报告不一致，已暂停导出。请刷新后重试。",
                  "History and report do not match. Refresh before exporting.",
                )}
              </p>
            )}
            {bundle && (
              <>
                <Comparison bundle={bundle} />
                <div className="rep-files">
                  <button onClick={() => save("html")}>
                    <FileText />
                    <span>
                      <b>{l("离线报告", "Offline report")}</b>
                      <small>
                        {l("HTML · 可打印为 PDF", "HTML · Print to PDF")}
                      </small>
                    </span>
                    <Download size={15} />
                  </button>
                  <button onClick={() => save("csv")}>
                    <Table2 />
                    <span>
                      <b>{l("作业明细", "Job details")}</b>
                      <small>{l("CSV · 毫秒原值", "CSV · Milliseconds")}</small>
                    </span>
                    <Download size={15} />
                  </button>
                  <button onClick={() => save("json")}>
                    <FileJson />
                    <span>
                      <b>{l("证据快照", "Evidence snapshot")}</b>
                      <small>
                        {l("JSON · 结构化数据", "JSON · Structured data")}
                      </small>
                    </span>
                    <Download size={15} />
                  </button>
                </div>
                <small>
                  {bundle.reference
                    ? l(
                        "两份实验的全部轮次。",
                        "All rounds of both experiments. ",
                      )
                    : l(
                        "本次实验的全部轮次。",
                        "All rounds of this experiment. ",
                      )}
                  {l(
                    "文件在本机生成，保留时间、输入摘要和证据索引，隐藏自定义名称、真实应用编号、连接、路径、日志与输出正文。",
                    "Generated locally. Includes timestamps, input hashes and evidence references. Omits names, real application IDs, connections, paths, logs and output content.",
                  )}
                </small>
              </>
            )}
            <div role="status" className="export-status">
              {generated && bundle && (
                <>
                  <Check size={15} />
                  {generated.format.toUpperCase()} ·{" "}
                  {l(
                    "已生成，请查看浏览器下载",
                    "Generated. Check browser downloads.",
                  )}
                </>
              )}
            </div>
            {failedDownload && (
              <p role="alert">
                {l(
                  "生成文件失败，请重新下载。",
                  "Could not create the file. Try again.",
                )}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
