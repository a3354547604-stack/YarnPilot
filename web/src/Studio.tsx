import {
  useLayoutEffect,
  useRef,
  useEffect,
  useReducer,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileCode2,
  FileText,
  Files,
  FolderOpen,
  Hash,
  ListChecks,
  Play,
  RotateCcw,
  Search,
  ShoppingBag,
  Square,
  Table2,
  Timer,
} from "lucide-react";
import {
  active,
  datasets,
  emptySession,
  inputVersion,
  reduceSession,
  sampleIds,
  templateIds,
  templates,
  type Dataset,
  type ResultRow,
  type Template,
} from "./demo";
import { queueNames } from "./model";
import { t } from "./locale";
import "./studio.css";

const icons = {
  wordcount: Hash,
  keywords: Search,
  access: FileCode2,
  sales: ShoppingBag,
  daily: Table2,
};
const colors = {
  wordcount: "blue",
  keywords: "aqua",
  access: "indigo",
  sales: "green",
  daily: "indigo",
};
const formats = {
  words: "Space-separated words",
  search: "One query per line",
  logs: "Time, HTTP status, request path",
  orders: "Order ID, date, category, amount in cents",
} as const;

export function useStudio() {
  const [session, send] = useReducer(reduceSession, emptySession);
  const [template, setTemplate] = useState<Template>("wordcount");
  const [name, setName] = useState<string | null>(null);
  const [queue, setQueue] = useState("default");
  const [selected, setSelected] = useState(0);
  const [file, setFile] = useState<Dataset>("words");
  const busy = session.runs.some(active);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(
      () => send({ type: "tick", now: performance.now() }),
      300,
    );
    return () => window.clearInterval(timer);
  }, [busy]);
  function choose(id: Template) {
    setTemplate(id);
    if (id !== template) setName(null);
    send({ type: "edit" });
  }
  return {
    session,
    send,
    template,
    choose,
    name,
    setName,
    queue,
    setQueue,
    selected,
    setSelected,
    file,
    setFile,
  };
}
type StudioState = ReturnType<typeof useStudio>;
type Actions = {
  studio: StudioState;
  go: (page: "jobs" | "data" | "runs") => void;
};

// Keep the selected item visible when arriving from another page on a narrow screen.
function ChoiceList({ children }: { children: React.ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = list.current!;
    const selected = row.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (
      selected &&
      matchMedia("(max-width: 820px)").matches &&
      row.scrollWidth > row.clientWidth
    ) {
      const left =
        selected.getBoundingClientRect().left -
        row.getBoundingClientRect().left;
      row.scrollLeft = left + (selected.offsetWidth - row.clientWidth) / 2;
    }
  }, []);
  return (
    <div ref={list} className="studio-list">
      {children}
    </div>
  );
}

function SymbolIcon({ id }: { id: Template }) {
  const Icon = icons[id];
  return (
    <span
      className="studio-icon"
      style={{ color: "var(--" + colors[id] + ")" }}
    >
      <Icon size={21} />
    </span>
  );
}

function Preview({ file }: { file: Dataset }) {
  const data = datasets[file];
  return (
    <div className="file-preview">
      <div className="row">
        <b>
          <FileText size={16} />
          {data.file}
        </b>
        <small>
          {inputVersion} · {data.rows.length} {t("rows")}
        </small>
      </div>
      <pre tabIndex={0} aria-label={t("Raw data")}>
        {data.rows.map((line, i) => (
          <span key={i}>
            <i aria-hidden="true">{i + 1}</i>
            {line}
          </span>
        ))}
      </pre>
    </div>
  );
}

export function DataStudio({ studio, go }: Actions) {
  const { file, setFile, choose } = studio;
  return (
    <div className="studio-grid">
      <section className="panel studio" data-glass=".52">
        <div className="row">
          <h2>{t("Sample files")}</h2>
          <span className="studio-count">{sampleIds.length}</span>
        </div>
        <ChoiceList>
          {sampleIds.map((id) => (
            <button
              key={id}
              aria-pressed={id === file}
              onClick={() => setFile(id)}
            >
              <span className="studio-icon">
                <FileText size={19} />
              </span>
              <span>
                <b>{datasets[id].file}</b>
                <small>
                  {inputVersion} · {datasets[id].rows.length} {t("rows")}
                </small>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </ChoiceList>
      </section>
      <section className="panel studio" data-glass=".62">
        <div className="row">
          <h2>{t("Preview data")}</h2>
          <span className="badge blue">{t("Sample datasets")}</span>
        </div>
        <p>{t(formats[file])}</p>
        <Preview file={file} />
        <h3>{t("Compatible jobs")}</h3>
        <div className="file-actions">
          {templateIds
            .filter((id) => templates[id].input === file)
            .map((id) => (
              <button
                className="soft"
                key={id}
                onClick={() => {
                  choose(id);
                  go("jobs");
                }}
              >
                <SymbolIcon id={id} />
                {t(templates[id].label)}
                <ArrowUpRight size={16} />
              </button>
            ))}
        </div>
        <p>{t("No active data connection is required.")}</p>
      </section>
    </div>
  );
}

export function Setup({ studio, go }: Actions) {
  const {
    session: { pending },
    template,
    choose,
    name,
    setName,
    queue,
    setQueue,
    send,
    setFile,
    setSelected,
  } = studio;
  const item = templates[template];
  const title = name ?? t(item.label);
  const file = item.input;
  return (
    <div className="studio-grid">
      <section className="panel studio" data-glass=".54">
        <div className="row">
          <h2>{t("Choose template")}</h2>
          <span className="studio-count">{templateIds.length}</span>
        </div>
        <ChoiceList>
          {templateIds.map((id) => (
            <button
              key={id}
              aria-pressed={id === template}
              onClick={() => choose(id)}
            >
              <SymbolIcon id={id} />
              <span>
                <b>{t(templates[id].label)}</b>
                <small>
                  {templates[id].engine} · {datasets[templates[id].input].file}
                </small>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </ChoiceList>
      </section>
      <section className="panel studio" data-glass=".62">
        <div className="row">
          <h2>{pending ? t("Review settings") : t("New job")}</h2>
          <span className="badge blue">{item.engine}</span>
        </div>
        <p>{t(item.description)}</p>
        {pending ? (
          <div className="review">
            {[
              [t("Job name"), pending.name],
              [t("Templates"), t(item.label)],
              [t("Input version"), datasets[file].file + " · " + inputVersion],
              [t("Queue"), pending.queue],
            ].map(([k, v]) => (
              <div className="row field" key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
            <p>
              {t("Queue selection is simulated.")}{" "}
              {t("Runs are cleared on refresh.")}
            </p>
            <div className="footer">
              <button className="more" onClick={() => send({ type: "edit" })}>
                <ArrowLeft size={15} />
                {t("Edit settings")}
              </button>
              <button
                className="primary"
                onClick={() => {
                  send({ type: "start", now: performance.now() });
                  setSelected(0);
                  go("runs");
                }}
              >
                <Play size={16} />
                {t("Start demo")}
              </button>
            </div>
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim())
                send({
                  type: "review",
                  draft: { template, name: title.trim(), queue },
                });
            }}
          >
            <div className="studio-controls">
              <label>
                {t("Job name")}
                <input
                  required
                  maxLength={64}
                  value={title}
                  aria-invalid={!title.trim()}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                {t("Queue")}
                <select
                  value={queue}
                  onChange={(e) => setQueue(e.target.value)}
                >
                  {queueNames.map((q) => (
                    <option key={q}>{q}</option>
                  ))}
                </select>
              </label>
            </div>
            {!title.trim() && <p role="alert">{t("Enter a job name.")}</p>}
            <div className="row">
              <h3>{t("Sample input")}</h3>
              <button
                className="more"
                type="button"
                onClick={() => {
                  setFile(file);
                  go("data");
                }}
              >
                <FolderOpen size={15} />
                {t("View input")}
              </button>
            </div>
            <Preview file={file} />
            <div className="footer">
              <small>{t("Browser only. No submission to Hadoop.")}</small>
              <button className="primary" disabled={!title.trim()}>
                {t("Review job")}
                <ArrowRight size={16} />
              </button>
            </div>
          </form>
        )}
        {pending && (
          <p role="status">{t("Browser only. No submission to Hadoop.")}</p>
        )}
      </section>
    </div>
  );
}

function Results({
  template,
  rows,
}: {
  template: Template;
  rows: ResultRow[];
}) {
  const sales = rows[0]?.cents != null;
  const headings = [
    t(templates[template].key),
    sales ? t("Orders") : t("Count"),
    ...(sales ? [t("Sales (CNY)")] : []),
  ];
  const output = rows.map(({ key, count, cents }) => [
    key,
    String(count),
    ...(cents == null ? [] : [(cents / 100).toFixed(2)]),
  ]);
  const data = [headings, ...output].map((r) => r.join(",")).join("\r\n");
  return (
    <>
      <div className="row result-head">
        <h3>{t("Calculation results")}</h3>
        <a
          href={
            "data:text/csv;charset=utf-8," + encodeURIComponent("\uFEFF" + data)
          }
          className="more"
          download={template + "-demo.csv"}
        >
          <Download size={15} />
          {t("Download CSV")}
        </a>
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {headings.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {output.map((line) => (
              <tr key={line[0]}>
                {line.map((v, i) => (
                  <td key={i}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function Runs({ studio, go }: Actions) {
  const {
    session: { runs },
    selected,
    setSelected,
    send,
    choose,
    setName,
    setQueue,
  } = studio;
  const run = runs.find((r) => r.id === selected) ?? runs[0];
  if (!run)
    return (
      <section className="panel studio empty" data-glass=".56">
        <Files size={30} />
        <h2>{t("No runs yet")}</h2>
        <p>{t("Select a template to start your first demo.")}</p>
        <button className="primary" onClick={() => go("jobs")}>
          {t("Choose template")}
          <ArrowRight size={16} />
        </button>
      </section>
    );
  const item = templates[run.template];
  return (
    <div className="studio-grid">
      <section className="panel studio" data-glass=".54">
        <div className="row">
          <h2>{t("Demo history")}</h2>
          <span className="studio-count">{runs.length}</span>
        </div>
        <ChoiceList>
          {runs.map((r) => (
            <button
              key={r.id}
              aria-pressed={r.id === run.id}
              onClick={() => setSelected(r.id)}
            >
              <SymbolIcon id={r.template} />
              <span>
                <b>{r.name}</b>
                <small>
                  DEMO-{r.id} · {t(r.status)}
                </small>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
        </ChoiceList>
        <p>{t("Runs are cleared on refresh.")}</p>
      </section>
      <section className="panel studio" data-glass=".62">
        <div className="row">
          <h2>{run.name}</h2>
          <span
            role="status"
            className={
              "badge " +
              (active(run)
                ? "blue"
                : run.status === "Succeeded"
                  ? "green"
                  : "amber")
            }
          >
            {t(run.status)}
          </span>
        </div>
        <p>
          DEMO-{run.id} · {t(item.label)} · {item.engine}
        </p>
        <div className="run-source">
          <ListChecks size={17} />
          {datasets[item.input].file} · {run.version}{" "}
          <span>
            {t("Queue")} · {run.queue}
          </span>
        </div>
        {active(run) ? (
          <div className="stage">
            <Timer size={19} />
            {run.status === "Waiting"
              ? t("Preparing the sample…")
              : t("Processing rows…")}
          </div>
        ) : run.results ? (
          <>
            <div className="stage">
              {run.status === "Succeeded" ? (
                <>
                  <CheckCircle2 size={18} />
                  {t("Sample verified")}
                </>
              ) : (
                <>
                  <ClipboardCheck size={18} />
                  {t("Sample mismatch")}
                </>
              )}
            </div>
            <Results template={run.template} rows={run.results} />
          </>
        ) : (
          <p>{t("Demo stopped. No output generated.")}</p>
        )}
        <div className="footer">
          <small>{t("Browser only. No submission to Hadoop.")}</small>
          {active(run) ? (
            <button
              className="soft"
              onClick={() => send({ type: "stop", id: run.id })}
            >
              <Square size={14} />
              {t("Stop demo")}
            </button>
          ) : (
            <button
              className="primary"
              onClick={() => {
                choose(run.template);
                setName(run.name);
                setQueue(run.queue);
                go("jobs");
              }}
            >
              <RotateCcw size={15} />
              {t("Run again")}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
