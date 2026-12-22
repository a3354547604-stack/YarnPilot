import { templates, templateIds, type Template } from "./templates";
import { t } from "./locale";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FolderOpen,
  ChevronRight,
  ArrowUp,
  X,
  Plus,
  Download,
  Trash2,
  RefreshCw,
  FileText,
  LoaderCircle,
  ArrowRight,
} from "lucide-react";
import { CopyButton } from "./CopyButton";
import { focusChoice } from "./ChoiceTrack";
import {
  missingHive,
  useVisibleChoice,
  api,
  say as l,
  problem,
  type Binding,
} from "./work";
import "./live-work.css";
import {
  AddInput,
  InputWriter,
  formatLabel,
  countLabel,
  inputSource,
  type InputFile,
} from "./InputWriter";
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
  const [clientError, setClientError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setClientError("");
    setSaved(null);
    setCheckedProfile(undefined);
    if (profile)
      api<Binding | null>("/client")
        .then((b) => {
          if (active) setSaved(b);
        })
        .catch((e) => {
          if (active) setClientError(problem(e));
        })
        .finally(() => {
          if (active) setCheckedProfile(profile);
        });
    return () => {
      active = false;
    };
  }, [profile, attempt]);
  return {
    clientError,
    retryClient: () => retry((n) => n + 1),
    checking: !!profile && checkedProfile !== profile,
    binding: saved && saved.profile === profile ? saved : null,
    setBinding: setSaved,
  };
}
type Entry = {
  name: string;
  folder: boolean;
  bytes: number;
  permission: string;
  modified: number;
};
function Explorer({
  binding,
  files,
  locate,
  close,
}: {
  binding: Binding;
  files: InputFile[];
  locate?: InputFile;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [path, setPath] = useState(locate ? "inputs" : "");
  const [list, show] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, fail] = useState("");
  const request = useRef(0);
  // Match only actual direct children of inputs. Other paths can have identical names.
  const byId = useMemo(() => new Map(files.map((f) => [f.id, f])), [files]);
  const target = path === "inputs" ? locate : undefined;
  const match =
    target && list.find((entry) => entry.folder && entry.name === target.id);
  const entries = match
    ? [match, ...list.filter((entry) => entry !== match)]
    : list;
  async function visit(next: string) {
    const id = ++request.current;
    setPath(next);
    setBusy(true);
    fail("");
    try {
      const entries = await api<Entry[]>(
        "/data/browse?path=" + encodeURIComponent(next),
      );
      if (request.current === id) show(entries);
    } catch (e) {
      if (request.current === id) fail(problem(e));
    } finally {
      if (request.current === id) setBusy(false);
    }
  }
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    void visit(path);
    return () => {
      request.current++;
      el.close();
    };
  }, []);
  return (
    <dialog
      className="studio live-work directory"
      ref={dialog}
      aria-labelledby="directory-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          close();
      }}
    >
      <div className="row">
        <h2 id="directory-title">
          <FolderOpen size={20} />
          {l("HDFS 工作区", "HDFS workspace")}
        </h2>
        <button
          type="button"
          className="directory-close"
          aria-label={l("关闭目录", "Close directory")}
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      <div className="directory-root">
        <small>
          {l("执行用户", "User")} · {binding.actor}
        </small>
        <code aria-label={l("工作区根地址", "Workspace root")}>
          {binding.fs}
          {binding.target.root}
        </code>
      </div>
      <div className="directory-path">
        {path && (
          <button
            className="soft"
            onClick={() => visit(path.split("/").slice(0, -1).join("/"))}
          >
            <ArrowUp size={15} />
            {l("上级", "Up")}
          </button>
        )}
        <code aria-label={l("当前目录", "Current directory")}>/{path}</code>
        {!path && <span>{l("根目录", "Root")}</span>}
        <button
          aria-label={l("刷新目录", "Refresh directory")}
          className="soft"
          disabled={busy}
          onClick={() => visit(path)}
        >
          <RefreshCw size={15} className={busy ? "busy-icon" : undefined} />
        </button>
      </div>
      <div className="directory-body" aria-busy={busy} key={path}>
        {busy ? (
          <p role="status" className="input-progress">
            {l("正在读取目录…", "Reading directory…")}
          </p>
        ) : error ? (
          <div className="input-retry">
            <p role="alert">{error}</p>
            <button className="more" onClick={() => visit(path)}>
              {l("重新读取目录", "Retry directory")}
            </button>
          </div>
        ) : (
          <>
            {target && !match ? (
              <p role="status">
                {target.name} · v{target.version}{" "}
                {l(
                  "对应的目录已找不到，请关闭窗口并刷新文件列表。",
                  "was not found. Close this window and refresh the file list.",
                )}
              </p>
            ) : (
              !list.length && (
                <p role="status">{l("此目录为空", "Empty directory")}</p>
              )
            )}
            {entries.map((entry) => {
              const file =
                path === "inputs" && entry.folder
                  ? byId.get(entry.name)
                  : undefined;
              const modified = new Date(entry.modified).toLocaleDateString();
              return (
                <button
                  className="dir-entry"
                  key={entry.name}
                  aria-current={entry === match ? "true" : undefined}
                  title={file ? entry.permission + " · " + modified : undefined}
                  disabled={!entry.folder}
                  onClick={() =>
                    visit(path ? path + "/" + entry.name : entry.name)
                  }
                >
                  <span className="studio-icon">
                    {entry.folder ? (
                      <FolderOpen size={18} />
                    ) : (
                      <FileText size={18} />
                    )}
                  </span>
                  <span>
                    <b>
                      {file ? file.name + " · v" + file.version : entry.name}
                    </b>
                    <small>
                      <code>
                        {file ? (
                          <>
                            {entry.name.slice(0, 16)}
                            <wbr />
                            {entry.name.slice(16)}
                          </>
                        ) : (
                          entry.permission
                        )}
                      </code>{" "}
                      ·{" "}
                      {file
                        ? file.rows.toLocaleString() + l(" 行", " rows")
                        : modified}
                      {!entry.folder &&
                        " · " + entry.bytes.toLocaleString() + " B"}
                    </small>
                  </span>
                  {entry.folder && <ChevronRight size={16} />}
                </button>
              );
            })}
          </>
        )}
      </div>
    </dialog>
  );
}

export function LiveData({
  binding,
  start,
  selection,
}: {
  binding: Binding;
  start: (template: Template, id: string) => void;
  selection: {
    query: string;
    setQuery: (query: string) => void;
    picked: string;
    pick: (id: string) => void;
  };
}) {
  const [files, setFiles] = useState<InputFile[]>([]);
  const [adding, setAdding] = useState(false);
  const [browsing, setBrowsing] = useState<{ locate?: InputFile }>();
  const { query, setQuery, picked, pick } = selection;
  const mounted = useRef(true);
  const [detail, show] = useState<{
    id: string;
    preview?: Preview;
    error?: string;
  }>();
  const [attempt, retry] = useState(0);
  const [error, fail] = useState("");
  const [pending, setPending] = useState<"list" | "write" | "remove" | null>(
    "list",
  );
  const busy = !!pending;
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState("");
  const [removeError, setRemoveError] = useState<{
    id: string;
    message: string;
    protected: boolean;
  }>();
  const removeButton = useRef<HTMLButtonElement>(null);
  function cancelRemove() {
    setConfirm("");
    requestAnimationFrame(() =>
      removeButton.current?.focus({ preventScroll: true }),
    );
  }
  const visible = files.filter((d) =>
    [d.name, formatLabel(d.kind), "v" + d.version, d.sha, d.id]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase().trim()),
  );
  const current = loaded ? visible.find((d) => d.id === picked) : undefined;
  function written(saved: InputFile) {
    setQuery("");
    setFiles((prev) => [saved, ...prev.filter((f) => f.id !== saved.id)]);
    pick(saved.id);
    setNotice(
      saved.name + " · v" + saved.version + l(" 已写入 HDFS", " saved to HDFS"),
    );
    setAdding(false);
    setConfirm("");
    fail("");
  }
  const listRef = useVisibleChoice(
    JSON.stringify([current?.id, query, visible.length]),
  );
  const removal = current?.id === removeError?.id ? removeError : undefined;
  const preview = detail?.id === current?.id ? detail?.preview : undefined;
  const previewError = detail?.id === current?.id ? detail?.error : undefined;
  // Fetch only the final choice after rapid navigation. A late response must
  // never attach the wrong contents or delete action to a different version.
  useEffect(() => {
    const id = current?.id;
    if (!id || detail?.id === id) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const preview = await api<Preview>("/data/" + id);
        if (!cancelled) show({ id, preview });
      } catch (e) {
        if (!cancelled) show({ id, error: problem(e) });
      }
    }, 110);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current?.id, attempt]);
  async function perform(
    task: () => Promise<void>,
    action: "list" | "write" | "remove" = "write",
  ) {
    setPending(action);
    fail("");
    setRemoveError(undefined);
    setConfirm("");
    setNotice("");
    try {
      await task();
    } catch (e) {
      if (action === "remove") {
        setRemoveError({
          id: confirm,
          message: problem(e),
          protected: e instanceof Error && e.message === "IN_USE",
        });
      } else {
        if (action === "list") setLoaded(false);
        fail(problem(e));
      }
    } finally {
      setPending(null);
    }
  }
  async function refresh() {
    const list = await api<InputFile[]>("/data");
    if (!mounted.current) return;
    show(undefined);
    setLoaded(true);
    setFiles(list);
    if (picked && !list.some((x) => x.id === picked)) {
      pick("");
      setNotice(
        l(
          "已选版本已不可用，请选择其他版本。",
          "The selected version is unavailable. Choose another one.",
        ),
      );
    } else if (!picked) pick(list[0]?.id ?? "");
    retry((n) => n + 1);
  }
  useEffect(() => {
    mounted.current = true;
    void perform(refresh, "list");
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <div className="studio-grid live-work">
      <section className="panel studio" data-glass=".57">
        <div className="row">
          <h2>
            {l("HDFS 输入文件", "HDFS input files")}{" "}
            {loaded && (
              <span className="studio-count">
                {visible.length}
                {query.trim() && " / " + files.length}
              </span>
            )}
          </h2>
          <button
            className="soft"
            disabled={busy}
            onClick={() => perform(refresh, "list")}
            aria-label={l("刷新文件", "Refresh files")}
          >
            <RefreshCw
              className={pending === "list" ? "busy-icon" : undefined}
              size={15}
            />
          </button>
        </div>
        <div className="input-actions">
          <button
            className="soft"
            aria-haspopup="dialog"
            title={l("浏览 HDFS 工作区", "Browse HDFS workspace")}
            onClick={() => {
              setConfirm("");
              setBrowsing({});
            }}
          >
            <FolderOpen size={16} />
            {l("浏览目录", "Browse")}
          </button>
          {loaded && files.length > 0 && (
            <button
              className="soft"
              aria-haspopup="dialog"
              disabled={busy}
              onClick={() => {
                setConfirm("");
                setAdding(true);
              }}
            >
              <Plus size={16} />
              {l("添加输入文件", "Add an input file")}
            </button>
          )}
        </div>
        {browsing && (
          <Explorer
            binding={binding}
            files={files}
            locate={browsing.locate}
            close={() => setBrowsing(undefined)}
          />
        )}
        {error && !loaded && (
          <div className="input-retry">
            <p role="alert">{error}</p>
            <button className="soft" onClick={() => perform(refresh, "list")}>
              <RefreshCw size={15} />
              {l("重新读取输入", "Retry inputs")}
            </button>
          </div>
        )}
        {files.length > 0 && loaded && (
          <div className="studio-controls vertical data-search">
            <input
              type="search"
              aria-label={l("搜索输入版本", "Search inputs")}
              placeholder={l(
                "文件名、格式、版本、ID 或 SHA-256",
                "File, format, version, ID or SHA-256",
              )}
              value={query}
              disabled={pending === "remove"}
              onChange={(e) => {
                setQuery(e.target.value);
                setConfirm("");
              }}
            />
          </div>
        )}
        {loaded && !!files.length && !visible.length && (
          <div className="row">
            <small>{l("未找到匹配的输入", "No matching inputs")}</small>
            <button
              className="more"
              onClick={() => {
                setQuery("");
                setConfirm("");
              }}
            >
              {t("Clear filters")}
            </button>
          </div>
        )}
        <div
          className="studio-list input-list"
          ref={listRef}
          onKeyDown={focusChoice}
        >
          {loaded &&
            visible.map((d) => (
              <button
                key={d.id}
                disabled={busy}
                aria-pressed={d.id === picked}
                onClick={() => {
                  setConfirm("");
                  setNotice("");
                  pick(d.id);
                }}
              >
                <span className="studio-icon">
                  <FileText size={18} />
                </span>
                <span>
                  <b>{d.name}</b>
                  <small>
                    {d.seed == null
                      ? l("上传", "Upload")
                      : l("实验生成", "Generated")}{" "}
                    · {formatLabel(d.kind)} · v{d.version} ·{" "}
                    {d.rows.toLocaleString()} {l("行", "rows")}
                  </small>
                </span>
              </button>
            ))}
        </div>
        {loaded && !busy && !error && !files.length && (
          <p>
            {l(
              "尚无输入。上传文件或生成实验输入后，即可配置作业。",
              "Create your first input.",
            )}
          </p>
        )}
        {files.length ? (
          <AddInput
            binding={binding}
            open={adding}
            close={() => setAdding(false)}
            written={written}
          />
        ) : (
          loaded && (
            <div className="upload-entry">
              <h3>{l("添加输入文件", "Add an input file")}</h3>
              <InputWriter
                binding={binding}
                busy={busy || !loaded}
                perform={perform}
                clearFeedback={() => {
                  fail("");
                  setNotice("");
                }}
                written={written}
              />
            </div>
          )
        )}
        {notice && <p role="status">{notice}</p>}
        {error && loaded && <p role="alert">{error}</p>}
      </section>
      <section className="panel studio" data-glass=".61">
        <div className="row">
          <h2>{loaded && current ? current.name : l("文件预览", "Preview")}</h2>
          {loaded && current && preview && (
            <a
              className="soft"
              href={"/api/v1/work/data/" + current.id + "/file"}
              download
            >
              <Download size={15} />
              {l("下载原文件", "Download")}
            </a>
          )}
        </div>
        {!loaded && busy && (
          <p role="status" className="input-progress">
            <LoaderCircle size={16} className="busy-icon" />
            {l("正在读取 HDFS 输入版本…", "Reading HDFS input versions…")}
          </p>
        )}
        {loaded && current && !preview && !previewError && (
          <p role="status" className="input-progress">
            <LoaderCircle size={16} className="busy-icon" />
            {l("正在加载文件预览…", "Loading file preview…")}
          </p>
        )}
        {loaded && previewError && (
          <div className="input-retry">
            <p role="alert">{previewError}</p>
            <button
              className="soft"
              onClick={() => {
                show(undefined);
                retry((n) => n + 1);
              }}
            >
              <RefreshCw size={15} />
              {l("重新加载预览", "Retry preview")}
            </button>
          </div>
        )}
        {loaded && preview && current ? (
          <>
            <p key={current.id} className="choice-summary">
              {formatLabel(current.kind)} · v{current.version} ·{" "}
              {current.rows.toLocaleString()} {l("行", "rows")} ·{" "}
              {current.size?.toLocaleString() ?? "—"} B · {inputSource(current)}
            </p>
            <div className="input-location">
              <span>{l("存储位置", "Location")}</span>
              <code title={preview.path} aria-label={preview.path}>
                {preview.path.endsWith("/inputs/" + current.id + "/data")
                  ? "inputs / " +
                    (current.id.length > 12
                      ? current.id.slice(0, 8) + "…" + current.id.slice(-4)
                      : current.id) +
                    " / data"
                  : preview.path}
              </code>
              <button
                className="more"
                aria-haspopup="dialog"
                disabled={busy}
                onClick={() => {
                  setConfirm("");
                  setBrowsing({ locate: current });
                }}
              >
                {l("在 HDFS 中定位", "Locate in HDFS")} <FolderOpen size={16} />
              </button>
            </div>
            <b className="input-preview-label">
              {l("文件预览", "File preview")}
            </b>
            <div className="file-preview">
              <pre tabIndex={0} aria-label={l("文件预览", "File preview")}>
                {preview.text}
              </pre>
            </div>
            {preview.truncated && (
              <p>
                {l(
                  "仅显示前 100 行且不超过 16 KiB。",
                  "First 100 lines, limited to 16 KiB.",
                )}
              </p>
            )}
            {templateIds
              .filter(
                (id) =>
                  templates[id].input === current.kind &&
                  !missingHive(binding, id),
              )
              .map((id) => {
                const value = current.expected?.[id];
                const label = t(templates[id].label);
                const action = l(
                  "用此文件配置作业",
                  "Set up job with this file",
                );
                return (
                  <div className="run-with" key={id}>
                    <div>
                      <b>{label}</b>
                      {value && (
                        <small className="input-expected">
                          {l("预期结果", "Expected output")} · {countLabel(id)}{" "}
                          {value.units} · {l("跳过行数", "Rejected rows")}{" "}
                          {value.invalid}
                          {value.cents > 0
                            ? " · ¥" + (value.cents / 100).toFixed(2)
                            : ""}
                        </small>
                      )}
                    </div>
                    <button
                      className="soft"
                      aria-label={action + " · " + label}
                      disabled={busy}
                      onClick={() => start(id, current.id)}
                    >
                      {action} <ArrowRight size={15} />
                    </button>
                  </div>
                );
              })}
            <details className="file-meta">
              <summary>
                {l(
                  "完整路径、校验值与副本",
                  "Full path, checksum and replicas",
                )}
              </summary>
              <div className="run-identifier">
                <code>{preview.path}</code>
                <CopyButton
                  value={preview.path}
                  label={l("复制 HDFS 路径", "Copy HDFS path")}
                />
              </div>
              {current.seed != null && (
                <p>
                  {l("生成器版本", "Generator")} · {current.generator}
                </p>
              )}
              <div className="run-source">
                SHA-256 <code>{preview.sha}</code>
                <CopyButton
                  value={preview.sha}
                  label={l("复制 SHA-256", "Copy SHA-256")}
                />
              </div>
              <p>
                {l("数据块", "Blocks")} {preview.blocks} ·{" "}
                {l("最少可用副本 / 目标", "Min. replicas / target")}{" "}
                {preview.available ?? l("无块信息", "Unavailable")} /{" "}
                {preview.replication} · <code>{preview.permission}</code>
              </p>
            </details>
            {removal && <p role="alert">{removal.message}</p>}
            {!removal?.protected && confirm !== current.id && (
              <div className="footer">
                <button
                  className="more remove"
                  ref={removeButton}
                  disabled={busy}
                  onClick={() => {
                    setRemoveError(undefined);
                    setConfirm(current.id);
                  }}
                >
                  <Trash2 size={15} />
                  {pending === "remove"
                    ? l("正在删除…", "Deleting…")
                    : l("删除版本", "Delete version")}
                </button>
              </div>
            )}
            {confirm === current.id && (
              <div
                className="notice choice-summary"
                onKeyDown={(e) => {
                  if (e.key === "Escape") cancelRemove();
                }}
              >
                <b>
                  {current.name} · v{current.version}
                </b>
                <p>
                  {l(
                    "永久删除此版本？已关联作业的输入无法删除。",
                    "Delete this version? Referenced versions are protected.",
                  )}
                </p>
                <div className="file-actions">
                  <button className="soft" autoFocus onClick={cancelRemove}>
                    {l("取消", "Cancel")}
                  </button>
                  <button
                    className="soft remove"
                    disabled={busy}
                    onClick={() =>
                      perform(async () => {
                        await api(
                          "/data/" + confirm + "?confirm=" + confirm,
                          "DELETE",
                          undefined,
                          binding,
                        );
                        if (!mounted.current) return;
                        const remaining = files.filter((f) => f.id !== confirm);
                        setFiles(remaining);
                        if (!remaining.length) setQuery("");
                        pick("");
                        show(undefined);
                        setNotice(
                          current.name +
                            " · v" +
                            current.version +
                            l(" 已删除", " deleted"),
                        );
                      }, "remove")
                    }
                  >
                    {l("确认删除", "Confirm deletion")}
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          !busy &&
          (!loaded || !current) && (
            <p>
              {!loaded && error
                ? l(
                    "读取失败，请重新读取输入。",
                    "Could not load the preview. Retry inputs.",
                  )
                : !files.length
                  ? l(
                      "添加文件后可在这里预览内容。",
                      "Add a file to preview its contents.",
                    )
                  : !visible.length
                    ? l(
                        "当前筛选没有匹配的文件。",
                        "No files match the current filter.",
                      )
                    : l(
                        "选择输入版本，预览内容或用它配置作业。",
                        "Select an input to preview it or configure a job.",
                      )}
            </p>
          )
        )}
      </section>
    </div>
  );
}
