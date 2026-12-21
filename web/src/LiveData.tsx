import { FolderOpen, ChevronLeft } from "lucide-react";
import {
  inputKinds,
  templates,
  templateIds,
  type Dataset,
  type Template,
} from "./templates";
import { t } from "./locale";
import { useEffect, useState } from "react";
import {
  Database,
  Download,
  Upload,
  Trash2,
  RefreshCw,
  FileText,
} from "lucide-react";
import { useVisibleChoice, api, say as l, problem, type Binding } from "./work";
import "./live-work.css";
export type InputFile = {
  id: string;
  kind: Dataset;
  name: string;
  sha: string;
  version: number;
  size: number;
  rows: number;
  generator: string;
  seed: number | null;
  expected?: Record<string, { units: number; invalid: number; cents: number }>;
};
type Preview = {
  blocks: number;
  replication: number;
  available: number | null;
  permission: string;
  path: string;
  sha: string;
  truncated: boolean;
  text: string;
};
export function useBinding(profile?: string) {
  const [saved, setSaved] = useState<Binding | null>(null);
  const [checkedProfile, setCheckedProfile] = useState<string>();
  useEffect(() => {
    let active = true;
    setSaved(null);
    setCheckedProfile(undefined);
    if (profile)
      api<Binding | null>("/client")
        .then((b) => {
          if (active) setSaved(b);
        })
        .catch(() => {
          if (active) setSaved(null);
        })
        .finally(() => {
          if (active) setCheckedProfile(profile);
        });
    return () => {
      active = false;
    };
  }, [profile]);
  return {
    checking: !!profile && checkedProfile !== profile,
    binding: saved && saved.profile === profile ? saved : null,
    setBinding: setSaved,
  };
}
export function FilePicker({
  label,
  kind,
  setKind,
  kinds = inputKinds,
}: {
  label: string;
  kind: Dataset;
  setKind: (k: Dataset) => void;
  kinds?: readonly Dataset[];
}) {
  return (
    <label>
      {label}
      <select value={kind} onChange={(e) => setKind(e.target.value as Dataset)}>
        {kinds.map((k) => (
          <option value={k} key={k}>
            {k === "words"
              ? l("通用词频", "Word count")
              : k === "search"
                ? l("搜索记录", "Queries")
                : k === "logs"
                  ? l("访问日志", "Access log")
                  : l("订单 CSV", "Orders CSV")}
          </option>
        ))}
      </select>
    </label>
  );
}
type Entry = {
  name: string;
  folder: boolean;
  bytes: number;
  permission: string;
  modified: number;
};
function Explorer() {
  const [path, setPath] = useState("");
  const [list, show] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const [visible, setVisible] = useState(false);
  async function visit(next: string) {
    setVisible(true);
    setBusy(true);
    fail("");
    try {
      show(await api<Entry[]>("/data/browse?path=" + encodeURIComponent(next)));
      setPath(next);
    } catch (e) {
      fail(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="directory">
      <button
        className="more"
        disabled={busy}
        onClick={() => (visible ? setVisible(false) : visit(""))}
      >
        <FolderOpen size={16} />
        {visible
          ? l("收起目录", "Close browser")
          : l("浏览 HDFS 工作区", "Browse workspace")}
      </button>
      {visible && (
        <div className="notice">
          <div className="file-actions">
            <button
              disabled={!path || busy}
              className="more"
              onClick={() => visit(path.split("/").slice(0, -1).join("/"))}
            >
              <ChevronLeft size={16} />
              {l("上级", "Up")}
            </button>
            <code>/{path}</code>
          </div>
          {error && <p role="alert">{error}</p>}
          {busy ? (
            <p role="status">{t("Loading")}</p>
          ) : (
            <div className="scroll">
              {list.map((entry) => (
                <button
                  className="dir-entry"
                  key={entry.name}
                  disabled={!entry.folder}
                  onClick={() =>
                    visit(path ? path + "/" + entry.name : entry.name)
                  }
                >
                  {entry.folder ? (
                    <FolderOpen size={15} />
                  ) : (
                    <FileText size={15} />
                  )}
                  <span>
                    {entry.name}
                    <small>
                      {entry.permission} ·{" "}
                      {entry.folder
                        ? new Date(entry.modified).toLocaleDateString()
                        : entry.bytes + " B"}
                    </small>
                  </span>
                </button>
              ))}
              {!list.length && <p>{l("目录为空", "Empty folder")}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function LiveData({
  binding,
  start,
}: {
  binding: Binding;
  start: (template: Template, id: string) => void;
}) {
  const [files, setFiles] = useState<InputFile[]>([]);
  const [picked, pick] = useState("");
  const [preview, show] = useState<Preview | null>(null);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(true);
  const [kind, setKind] = useState<Dataset>("words");
  const [generatorKind, setGeneratorKind] = useState<Dataset>("orders");
  const [file, setFile] = useState<File>();
  const [confirm, setConfirm] = useState("");
  const listRef = useVisibleChoice(picked);
  const current = files.find((d) => d.id === picked);
  async function perform(task: () => Promise<void>) {
    setBusy(true);
    fail("");
    setConfirm("");
    try {
      await task();
    } catch (e) {
      fail(problem(e));
    } finally {
      setBusy(false);
    }
  }
  async function view(id: string) {
    pick(id);
    show(null);
    if (id) show(await api<Preview>("/data/" + id));
  }
  async function refresh(preferred?: string) {
    const list = await api<InputFile[]>("/data");
    setFiles(list);
    await view(preferred ?? list[0]?.id ?? "");
  }
  useEffect(() => {
    void perform(refresh);
  }, []);
  async function upload() {
    if (!file || file.size === 0 || file.size > 2097152) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    let content = "";
    for (let i = 0; i < bytes.length; i += 8192)
      content += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const saved = await api<InputFile>(
      "/data",
      "POST",
      {
        kind,
        name: file.name,
        content: btoa(content),
      },
      binding,
    );
    await refresh(saved.id);
  }
  async function generate(form: FormData) {
    const saved = await api<InputFile>(
      "/data/generate",
      "POST",
      {
        kind: generatorKind,
        rows: Number(form.get("rows")),
        seed: Number(form.get("seed")),
      },
      binding,
    );
    await refresh(saved.id);
  }
  return (
    <div className="studio-grid live-work">
      <section className="panel studio" data-glass=".57">
        <div className="row">
          <h2>HDFS · {l("输入目录", "Inputs")}</h2>
          <button
            className="soft"
            disabled={busy}
            onClick={() => perform(refresh)}
            aria-label={l("刷新文件", "Refresh files")}
          >
            <RefreshCw size={15} />
          </button>
        </div>
        <p>
          {binding.fs}
          {binding.target.root}
        </p>
        <Explorer />
        <div className="studio-list" ref={listRef}>
          {files.map((d) => (
            <button
              key={d.id}
              disabled={busy}
              aria-pressed={d.id === picked}
              onClick={() => perform(() => view(d.id))}
            >
              <span className="studio-icon">
                <FileText size={18} />
              </span>
              <span>
                <b>{d.name}</b>
                <small>
                  v{d.version} · {d.rows} {l("行", "rows")} · {d.size} B
                </small>
              </span>
            </button>
          ))}
        </div>
        {!busy && !files.length && (
          <p>{l("尚无输入，请先写入一份数据。", "Create your first input.")}</p>
        )}
        <h3>{l("写入新版本", "Create version")}</h3>
        <div className="studio-controls vertical">
          <FilePicker
            label={l("数据格式", "Format")}
            kind={kind}
            setKind={setKind}
          />
          <label>
            {l("本地文件（UTF-8，最大 2 MiB）", "UTF-8 file up to 2 MiB")}
            <input
              type="file"
              disabled={busy}
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </label>
        </div>
        <button
          className="primary"
          disabled={busy || !file || file.size === 0 || file.size > 2097152}
          onClick={() => perform(upload)}
        >
          <Upload size={16} />
          {l("上传至 HDFS", "Upload to HDFS")}
        </button>
        {file && (!file.size || file.size > 2097152) && (
          <p role="alert">
            {l(
              "请选择非空、大小不超过 2 MiB 的文件。",
              "Choose a non-empty file up to 2 MiB.",
            )}
          </p>
        )}
        <details className="input-generator">
          <summary>{l("生成实验输入", "Generate experiment input")}</summary>
          <p>
            {l(
              "在当前 HDFS 工作区写入独立的输入版本，不会启动作业。",
              "Create an input version in this HDFS workspace without starting a job.",
            )}
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (busy) return;
              const data = new FormData(event.currentTarget);
              void perform(() => generate(data));
            }}
          >
            <div className="studio-controls vertical">
              <FilePicker
                label={l("生成格式", "Input format")}
                kind={generatorKind}
                setKind={setGeneratorKind}
                kinds={inputKinds.filter((k) => k !== "words")}
              />
            </div>
            <div className="studio-controls">
              <label>
                {l("生成行数", "Rows")}
                <input
                  name="rows"
                  type="number"
                  defaultValue={120}
                  min={1}
                  max={40000}
                  required
                />
              </label>
              <label>
                {l("随机种子", "Seed")}
                <input
                  name="seed"
                  type="number"
                  defaultValue={42}
                  min={-2147483647}
                  max={2147483647}
                  required
                />
              </label>
            </div>
            <button type="submit" className="soft" disabled={busy}>
              {l("生成并写入 HDFS", "Generate in HDFS")}
            </button>
          </form>
        </details>
        {error && <p role="alert">{error}</p>}
      </section>
      <section className="panel studio" data-glass=".61">
        <div className="row">
          <h2>{current?.name ?? l("文件预览", "Preview")}</h2>
          <span className="badge green">
            <Database size={13} />
            HDFS
          </span>
        </div>
        {busy && <p role="status">{l("正在访问 HDFS…", "Accessing HDFS…")}</p>}
        {!busy && preview && current ? (
          <>
            <p>{preview.path}</p>
            <div className="run-source">
              SHA-256 <code>{preview.sha}</code>
            </div>
            <p>
              {current.kind} · v{current.version} · {current.generator}{" "}
              {current.seed != null ? " · seed " + current.seed : ""} ·{" "}
              {current.rows} {l("行", "rows")}
            </p>
            <p>
              {l("数据块", "Blocks")} {preview.blocks} ·{" "}
              {l("最少可用副本 / 目标", "Min. replicas / target")}{" "}
              {preview.available ?? l("无块信息", "Unavailable")} /{" "}
              {preview.replication} · <code>{preview.permission}</code>
            </p>
            {Object.entries(current.expected ?? {}).map(([name, value]) => (
              <p key={name}>
                {t(templates[name as Template].label)} ·{" "}
                {l("有效计数", "Count")} {value.units} ·{" "}
                {l("异常行", "Rejected")} {value.invalid}{" "}
                {value.cents > 0 ? " · ¥" + (value.cents / 100).toFixed(2) : ""}
              </p>
            ))}
            <div className="file-preview">
              <pre tabIndex={0}>{preview.text}</pre>
            </div>
            {preview.truncated && (
              <p>
                {l(
                  "仅显示前 100 行且不超过 16 KiB。",
                  "First 100 lines, limited to 16 KiB.",
                )}
              </p>
            )}
            <div className="file-actions run-with">
              {templateIds
                .filter((id) => templates[id].input === current.kind)
                .map((id) => (
                  <button
                    key={id}
                    className="primary"
                    onClick={() => start(id, current.id)}
                  >
                    {t(templates[id].label)} ↗
                  </button>
                ))}
            </div>
            <div className="footer">
              <a
                className="soft"
                href={"/api/v1/work/data/" + current.id + "/file"}
                download
              >
                <Download size={15} />
                {l("下载原文件", "Download")}
              </a>
              <button
                className="more remove"
                disabled={busy}
                onClick={() => setConfirm(current.id)}
              >
                <Trash2 size={15} />
                {l("删除版本", "Delete version")}
              </button>
            </div>
            {confirm === current.id && (
              <div className="notice">
                <p>
                  {l(
                    "永久删除此版本？已关联作业的输入无法删除。",
                    "Delete this version? Referenced versions are protected.",
                  )}
                </p>
                <div className="file-actions">
                  <button className="soft" onClick={() => setConfirm("")}>
                    {l("取消", "Cancel")}
                  </button>
                  <button
                    className="primary"
                    onClick={() =>
                      perform(async () => {
                        await api(
                          "/data/" + confirm + "?confirm=" + confirm,
                          "DELETE",
                          undefined,
                          binding,
                        );
                        await refresh();
                      })
                    }
                  >
                    {l("确认删除", "Confirm deletion")}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <p>
            {l(
              "选中一个输入版本后可查看路径、摘要和预览。",
              "Select a version to inspect its path, digest and preview.",
            )}
          </p>
        )}
      </section>
    </div>
  );
}
