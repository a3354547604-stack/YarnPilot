import { templates, templateIds, type Template } from "./templates";
import { t } from "./locale";
import { useEffect, useRef, useState } from "react";
import {
  FolderOpen,
  FolderTree,
  ChevronRight,
  Ellipsis,
  HardDrive,
  Activity,
  FileSpreadsheet,
  Upload,
  Pencil,
  Search,
  ArrowDown,
  ChevronLeft,
  ArrowUp,
  X,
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
import { StorageInventory } from "./StorageInventory";
import { ChartPie } from "lucide-react";
import {
  AddInput,
  jobLimit,
  sizeLabel,
  validFilename,
  formatLabel,
  type InputFile,
} from "./InputWriter";
type Preview = {
  runId?: string;
  runName?: string;
  busy?: boolean;
  owner?: string;
  modified?: number;
  size?: number;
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

import "./files.css";
type View = { id: string; preview?: Preview; error?: string };
type Action = "more" | "rename" | "delete" | "templates" | "usage" | "legacy";
function timeLabel(ms?: number) {
  return ms
    ? new Date(ms).toLocaleString(undefined, {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
}
function label(d: InputFile) {
  switch (d.meta?.source) {
    case "registered":
    case "external":
    case "readonly":
      return l("只读", "Read-only");
    case "changed":
      return l("已变化 · 只读", "Changed · Read-only");
    case "folder":
      return l("文件夹", "Folder");
    case undefined:
      return l("早期保存 · 只读", "Earlier input · Read only");
    default:
      return "";
  }
}
const fileUrl = (id: string, op: string, path: string) =>
  "/files/" + id + "/" + op + "?dir=" + encodeURIComponent(path);

// The selection token changes on edits. A file keeps its identity across renames.
function sameFile(a: InputFile, b: InputFile) {
  return (
    a.id === b.id ||
    (!!a.meta?.fileId && a.meta.fileId === b.meta?.fileId) ||
    (!!a.meta?.path && a.meta.path === b.meta?.path)
  );
}

function replaceFile(
  files: InputFile[],
  next: InputFile,
  previous?: InputFile,
) {
  const matches = (row: InputFile) =>
    sameFile(row, next) || (!!previous && sameFile(row, previous));
  const index = files.findIndex(matches);
  const rest = files.filter((row) => !matches(row));
  rest.splice(index < 0 ? 0 : index, 0, next);
  return rest;
}

export function LiveData({
  binding,
  start,
  selection,
  openRun,
}: {
  openRun: (id: string) => void;
  binding: Binding;
  start: (template: Template, id: string) => void;
  selection: {
    path: string;
    go: (dir: string) => void;
    query: string;
    setQuery: (query: string) => void;
    picked: string;
    pick: (id: string) => void;
  };
}) {
  const { path, go, query, setQuery, picked, pick } = selection;
  const [order, sort] = useState<{
    field: "name" | "size" | "modified";
    dir: number;
  }>({ field: "modified", dir: -1 });
  const [archive, setArchive] = useState<"found" | "unknown">();
  const [inventory, setInventory] = useState(false);
  const [tree, setTree] = useState(() => matchMedia("(min-width:1100px)").matches);
  // Keep only the ancestor pages traversed by this view. Never scan the workspace recursively.
  const [branches, setBranches] = useState(new Map<string,string[]>());
  const [folded, setFolded] = useState(new Set<string>());
  const [pages, setPages] = useState<string[]>([""]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const paged = pages.length > 1 || !!nextPage;
  const [files, setFiles] = useState<InputFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, fail] = useState("");
  const [notice, note] = useState("");
  const [adding, add] = useState(false);
  const [action, ask] = useState<Action>();
  const [saving, setSaving] = useState(false);
  const [name, rename] = useState("");
  const [detail, show] = useState<View>();
  const [retry, tick] = useState(0);
  const [legacy, setLegacy] =
    useState<{ name: string; status: string; from: string; to: string }[]>();
  const [usage, setUsage] = useState<boolean>();
  const [compact, expand] = useState(
    () => !!picked && !matchMedia("(max-width:850px)").matches,
  );
  const request = useRef(0);
  const menu = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const busy = loading || saving;
  const folder = path === "legacy" ? "inputs" : path;
  const listed = files.filter((d) =>
    path === "legacy" ? !d.meta : path !== "inputs" || !!d.meta,
  );
  const matchesQuery = (d: InputFile) =>
    [d.name, d.kind && formatLabel(d.kind), label(d)]
      .join(" ")
      .toLowerCase()
      .includes(query.toLowerCase().trim());
  const visible = listed.filter(matchesQuery);
  visible.sort((a, b) => {
    const folders =
      Number(b.meta?.source === "folder") - Number(a.meta?.source === "folder");
    const diff =
      order.field === "name"
        ? a.name.localeCompare(b.name, undefined, { numeric: true })
        : order.field === "size"
          ? a.size - b.size
          : (a.meta?.modified ?? 0) - (b.meta?.modified ?? 0);
    return folders || order.dir * diff;
  });
  const current = visible.find((d) => d.id === picked);
  const preview = detail?.id === picked ? detail.preview : undefined;
  const listRef = useVisibleChoice(
    JSON.stringify([picked, path, visible.length, order]),
  );
  const seq = useRef(0);
  function reset() {
    seq.current++;
    ask(undefined);
    setUsage(undefined);
    setLegacy(undefined);
    note("");
    fail("");
  }
  function closeDetail() {
    reset();
    expand(false);
    pick("");
    listRef.current
      ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?.focus({ preventScroll: true });
  }
  function select(d: InputFile) {
    reset();
    if (d.meta?.source === "folder") return visit(d.meta.path);
    pick(d.id);
    if (matchMedia("(max-width:1350px)").matches) setTree(false);
    expand(true);
  }
  function visit(dir: string) {
    if (busy) return;
    reset();
    expand(false);
    pick("");
    setQuery("");
    setFolded(new Set());
    go(dir);
    void load(dir, "");
  }
  async function load(dir: string, preferred: string, cursors = [""]) {
    const task = ++request.current;
    setLoading(true);
    setArchive(undefined);
    show(undefined);
    reset();
    try {
      const page = await api<{ items: InputFile[]; next: string | null } | InputFile[]>(
        "/files?path=" +
          encodeURIComponent(dir === "legacy" ? "inputs" : dir) +
          "&limit=200&cursor=" + encodeURIComponent(cursors.at(-1)!),
      );
      if (task !== request.current) return;
      const all = Array.isArray(page) ? page : page.items;
      setPages(cursors);
      setNextPage(Array.isArray(page) ? null : page.next);
      setFiles(all);
      setBranches(previous => {
        const keep = new Map([...previous].filter(([parent])=>dir.startsWith(parent + "/")));
        keep.set(dir, all.flatMap(d => d.meta?.source === "folder" &&
          d.meta.path === dir + "/" + d.name && !d.name.includes("/") ? [d.meta.path] : []));
        return keep;
      });
      if(dir==="outputs"){
        // Only inspect the workspace root. Do not scan a potentially large runs/ directory.
        void api<{name:string;folder:boolean}[]>("/data/browse").then(entries=>{
          if(task===request.current && entries.some(e=>e.name==="runs"&&e.folder))setArchive("found");
        }).catch(()=>{if(task===request.current)setArchive("unknown")});
      }
      const match = all.find((d) => d.id === preferred);
      if (dir === "inputs" && match && !match.meta) go("legacy");
      if (preferred && !match) {
        pick("");
        expand(false);
        note(
          l("当前页中找不到选中的文件，请重新选择。", "Selection not found on this page. Select again."),
        );
      }
    } catch (err) {
      if (task === request.current) {
        setPages([""]);
        setNextPage(null);
        setFiles([]);
        setBranches(new Map());
        fail(problem(err));
      }
    } finally {
      if (task === request.current) setLoading(false);
    }
  }
  useEffect(() => {
    void load(path, picked);
    return () => {
      request.current++;
      seq.current++;
    };
  }, []);
  useEffect(() => {
    if (!current || !compact || loading) return;
    const id = current.id;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const result = await api<Preview>(fileUrl(id, "preview", folder));
        if (!cancelled) show({ id, preview: result });
      } catch (err) {
        if (!cancelled) show({ id, error: problem(err) });
      }
    }, 90);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current?.id, retry, loading, folder, compact]);
  useEffect(() => {
    function close(e: PointerEvent) {
      if (
        (action === "more" || action === "templates") &&
        !(e.target as HTMLElement).closest(".fh-options")
      )
        ask(undefined);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !saving && !adding && !inventory) {
        if (action) reset();
        else if (compact) closeDetail();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [action, adding, saving, compact, inventory]);
  function turn(cursors: string[]) {
    pick("");
    expand(false);
    void load(path, "", cursors);
  }
  function saved(d: InputFile, previous?: InputFile) {
    reset();
    if (!previous && !matchesQuery(d)) setQuery("");
    add(false);
    show(undefined);
    setFiles((old) => replaceFile(old, d, previous));
    const hidden = !!previous && !matchesQuery(d);
    pick(hidden ? "" : d.id);
    expand(!hidden);
    note(
      d.name +
        (hidden
          ? l(
              " 已重命名，不符合当前筛选条件",
              " renamed, hidden by the current filter",
            )
          : l(" 已保存", " saved")),
    );
    tick((v) => v + 1);
  }
  async function apply(
    op: "delete" | "rename" | "register",
    template?: Template,
  ) {
    if (!current || busy) return;
    const id = current.id;
    fail("");
    setSaving(true);
    try {
      if (op === "delete") {
        await api(
          "/files/" + id + "?confirm=" + id,
          "DELETE",
          undefined,
          binding,
        );
        reset();
        setFiles((old) => old.filter((row) => !sameFile(row, current)));
        pick("");
        expand(false);
        note(current.name + l(" 已删除", " removed"));
      } else {
        const data = await api<InputFile>(
          "/files/" + id + "/" + op,
          "POST",
          op === "rename"
            ? { name }
            : { kind: template && templates[template].input, template },
          binding,
        );
        if (template) {
          pick(data.id);
          ask(undefined);
          setFiles((old) => replaceFile(old, data, current));
          start(template, data.id);
        } else saved(data, current);
      }
    } catch (e) {
      fail(problem(e));
    } finally {
      setSaving(false);
    }
  }
  async function inspect(what: "usage" | "legacy") {
    reset();
    ask(what);
    const n = seq.current;
    try {
      if (what === "usage") {
        const result = await api<{ busy: boolean }>(
          "/files/" + picked + "/usage",
        );
        if (n === seq.current) setUsage(result.busy);
      } else {
        const result = await api<NonNullable<typeof legacy>>(
          "/files/migration-preview",
        );
        if (n === seq.current) setLegacy(result);
      }
    } catch (e) {
      if (n === seq.current) fail(problem(e));
    }
  }
  const source = current?.meta?.source;
  const managed = source === "upload" || source === "generated";
  const register = source === "external" || source === "changed";
  const choices = templateIds.filter(
    (id) =>
      (source === "registered" || templates[id].input === current?.kind) &&
      !missingHive(binding, id),
  );
  const download = current
    ? "/api/v1/work" + fileUrl(current.id, "download", folder)
    : "";
  const canRun =
    path === "inputs" || path === "legacy"
      ? current && current.size <= jobLimit && choices.length > 0
      : false;
  const safePath = preview?.path ?? current?.meta?.path;
  function branch(dir: string): React.ReactNode {
    const active = folder === dir;
    const child = folder.startsWith(dir + "/") ? dir + "/" + folder.slice(dir.length+1).split("/")[0] : null;
    const children = branches.get(dir) ?? (child ? [child] : []);
    const expanded = children.length > 0 && !folded.has(dir);
    const title = dir.slice(dir.lastIndexOf("/") + 1);
    return <li key={dir}>
      <div className="fh-branch" data-current={active}>
        {!!children.length && <button disabled={busy} aria-expanded={expanded}
          aria-label={(expanded ? l("收起 ","Collapse ") : l("展开 ","Expand ")) + title}
          onClick={() => setFolded(prev => {
            const next = new Set(prev);
            if (expanded) next.add(dir); else next.delete(dir);
            return next;
          })}><ChevronRight size={14}/></button>}
        <button disabled={busy} title={dir} aria-label={l("打开目录 ","Open folder ") + title} aria-current={active ? "page" : undefined}
          onClick={()=>{if (!active || path === "legacy") visit(dir);
            else setFolded(new Set());
            if (matchMedia("(max-width:850px)").matches) setTree(false);
          }}>
          <FolderOpen size={15}/><span>{title}</span>
        </button>
      </div>
      {expanded && <ul>{children.map(branch)}</ul>}
    </li>;
  }
  const tabs = [
    ["inputs", l("输入文件", "Inputs")],
    ["outputs", l("作业输出", "Outputs")],

  ];
  return (
    <>
    {inventory && <StorageInventory
      binding={binding} openRun={openRun} back={() => setInventory(false)}
      browse={(dir) => {setInventory(false);visit(dir);}} />}
    <section
      style={inventory ? {display:"none"}:undefined}
      className="panel studio live-work file-hub"
      data-compact={compact && !!current}
      data-glass=".57"
    >
      <header className="fh-toolbar">
        <h2>
          <HardDrive size={21} />
          {l("HDFS 文件", "HDFS files")}
        </h2>
        <div className="fh-tools">
          <button className="soft storage-entry" disabled={busy || adding} onClick={()=>{reset(); setInventory(true)}}>
            <ChartPie size={16}/>{l("存储用量","Storage usage")}
          </button>
          <button
            className="soft"
            aria-label={l("刷新文件", "Refresh files")}
            disabled={busy}
            onClick={() => load(path, picked)}
          >
            <RefreshCw className={loading ? "busy-icon" : ""} size={16} />
          </button>
          {path === "inputs" && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => add(true)}
            >
              <Upload size={16} />
              {l("上传文件", "Upload")}
            </button>
          )}
          {path === "legacy" && (
            <button
              className="soft"
              disabled={busy}
              onClick={() => inspect("legacy")}
            >
              {l("迁移预览", "Migration preview")}
            </button>
          )}
        </div>
      </header>
      <AddInput
        binding={binding}
        open={adding}
        close={() => add(false)}
        written={saved}
      />
      {failed && <p role="alert">{failed}</p>}
      {notice && (
        <div className="fh-feedback" role="status">
          {notice}
          <button
            aria-label={l("关闭提示", "Dismiss")}
            onClick={() => note("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {action === "legacy" && (
        <div className="fh-confirm">
          <div className="row">
            <b>{l("仅预览，不会修改文件", "Read-only migration preview")}</b>
            <button className="soft" onClick={reset}>
              {l("关闭", "Close")}
            </button>
          </div>
          {!legacy && !failed && (
            <LoaderCircle className="busy-icon" size={17} />
          )}
          {legacy?.map((f) => (
            <p key={f.from}>
              <b>{f.name}</b> ·{" "}
              {(
                {
                  COPY: l("可复制", "Ready"),
                  MISSING: l("缺失", "Missing"),
                  CONFLICT: l("同名冲突", "Conflict"),
                  CHANGED: l("已变化", "Changed"),
                } as Record<string, string>
              )[f.status] ?? l("需复核", "Review")}
              <br />
              <code>
                {f.from} → {f.to}
              </code>
            </p>
          ))}
          {!legacy?.length && legacy && (
            <small>{l("没有早期保存的输入文件。", "No legacy inputs.")}</small>
          )}
        </div>
      )}
      <div className="fh-layout" data-tree={tree}>
        {tree && <aside className="fh-tree" id="workspace-tree" aria-label={l("工作目录树","Workspace folders")}>
          <b>{l("工作目录","Workspace")}</b>
          <ul>{branch("inputs")}{branch("outputs")}{folder.split("/")[0]==="runs" && branch("runs")}</ul>
          {paged && <small>{l("仅列出当前页的子目录。","Only folders on this page are listed.")}</small>}
        </aside>}
      <div className="fh-grid">
        <div className="fh-nav">
          <div className="fh-navigation">
          <button className="soft fh-toggle" aria-expanded={tree} aria-controls="workspace-tree"
            title={l("目录树","Folder tree")} aria-label={l("目录树","Folder tree")}
            onClick={()=>{
              if (compact && !tree && matchMedia("(max-width:1350px)").matches) closeDetail();
              setTree(v=>!v);
            }}><FolderTree size={17}/></button>
          <div className="fh-switch">
            {tabs.map(([value, title]) => (
              <button
                key={value}
                aria-pressed={(path === "legacy" || path.split("/")[0] === "inputs" ? "inputs" : "outputs") === value}
                disabled={busy}
                onClick={() => visit(value)}
              >
                {title}
              </button>
            ))}
          </div>
          </div>
          {!loading && path === "inputs" && files.some(d=>!d.meta) && (
            <button className="more earlier-files" onClick={()=>{pick("");expand(false);setQuery("");go("legacy");}}>
              <FolderOpen size={15}/>{l("查看早期保存的输入文件","View earlier inputs")} ({files.filter(d=>!d.meta).length})
            </button>
          )}
          {path==="outputs" && archive && (
            <button className="more earlier-files" onClick={()=>visit("runs")}>
              <FolderOpen size={15}/>{archive==="found"?l("查看早期作业的输出","View earlier job outputs"):l("检查早期输出目录","Check earlier outputs")}
            </button>
          )}
          {(path==="legacy"||path.split("/")[0]==="runs")&&<p className="earlier-files">
            {l("这里的文件沿用早期的 HDFS 目录，仅供读取。","Earlier files remain in their original HDFS folders, read-only.")}
            <button className="more" onClick={()=>visit(path==="legacy"?"inputs":"outputs")}>{l("返回当前目录","Back to current files")}</button>
          </p>}
          <div className="fh-search">
            {path.includes("/") && (
              <button
                className="soft"
                aria-label={l("上级", "Up")}
                onClick={() => visit(path.slice(0, path.lastIndexOf("/")))}
                disabled={busy}
              >
                <ArrowUp size={15} />
              </button>
            )}
            <label>
              <Search size={16} />
              <input
                type="search"
                value={query}
                disabled={busy}
                onChange={(e) => {
                  reset();
                  setQuery(e.target.value);
                }}
                placeholder={l("搜索文件", "Search files")}
                aria-label={l("搜索文件", "Search files")}
              />
            </label>
          </div>
          <div className="fh-crumb">
            <FolderOpen size={14} />
            <span title={binding.target.root + "/" + folder}>{folder}
              {path==="inputs" && l(" · 提交作业时使用的原始数据"," · Source files for jobs")}
              {path==="outputs" && l(" · 作业完成后生成的结果"," · Results produced by jobs")}
            </span>
            <small>
              {paged && l("本页 ", "Page ")}{visible.length}
              {query && " / " + listed.length}
              {visible.some((d) => d.meta?.source !== "folder") && (
                <span
                  title={l(
                    "仅统计列表中的文件，不含子目录和副本",
                    "Listed files only, excluding subfolders and replicas",
                  )}
                >
                  {" "}
                  ·{" "}
                  {sizeLabel(
                    visible.reduce(
                      (sum, d) =>
                        sum + (d.meta?.source === "folder" ? 0 : d.size),
                      0,
                    ),
                  )}
                </span>
              )}
            </small>
          </div>
          {!loading && paged && (
            <div className="fh-pages">
              <button className="soft" disabled={busy || pages.length === 1}
                onClick={() => turn(pages.slice(0, -1))}>{l("上一页", "Previous")}</button>
              <small aria-live="polite">
                {l(`第 ${pages.length} 页 · 仅搜索和排序本页`, `Page ${pages.length} · Search and sort this page only`)}
              </small>
              <button className="soft" disabled={busy || !nextPage}
                onClick={() => nextPage && turn([...pages, nextPage])}>{l("下一页", "Next")}</button>
            </div>
          )}
          {listed.length > 0 && (
            <div
              className="fh-sort"
              role="group"
              aria-label={l("排序", "Sort")}
            >
              {(["name", "size", "modified"] as const).map((field) => (
                <button
                  key={field}
                  disabled={busy}
                  aria-pressed={order.field === field}
                  aria-label={
                    {
                      name: l("按名称排序", "Sort by name"),
                      size: l("按大小排序", "Sort by size"),
                      modified: l("按修改时间排序", "Sort by modified"),
                    }[field]
                  }
                  onClick={() =>
                    sort({
                      field,
                      dir:
                        order.field === field
                          ? -order.dir
                          : field === "name"
                            ? 1
                            : -1,
                    })
                  }
                >
                  {
                    {
                      name: l("名称", "Name"),
                      size: l("大小", "Size"),
                      modified: l("修改时间", "Modified"),
                    }[field]
                  }
                  {order.field === field &&
                    (order.dir === 1 ? (
                      <ArrowUp size={13} />
                    ) : (
                      <ArrowDown size={13} />
                    ))}
                </button>
              ))}
            </div>
          )}
          {loading ? (
            <div className="fh-wait" role="status">
              {l("正在读取目录…", "Reading directory…")}
            </div>
          ) : !visible.length ? (
            <div className="fh-empty">
              <FolderOpen size={27} />
              {failed ? (
                <button className="soft" onClick={() => load(path, picked)}>
                  {l("重试", "Retry")}
                </button>
              ) : query ? (
                <>
                  <b>{paged ? l("本页无匹配文件", "No matches on this page") : l("未找到匹配文件", "No matching files")}</b>
                  <button className="more" onClick={() => setQuery("")}>
                    {t("Clear filters")}
                  </button>
                </>
              ) : (
                <>
                  <b>{paged ? l("本页没有此类文件", "No files of this type on this page") : l("目录为空", "Empty folder")}</b>
                  {path === "inputs" && (
                    <small>
                      {l(
                        "上传文件后即可预览内容或创建作业。",
                        "Upload a file to preview it or start a job.",
                      )}
                    </small>
                  )}
                </>
              )}
            </div>
          ) : (
            <div
              className="studio-list input-list"
              key={path}
              ref={listRef}
              onKeyDown={focusChoice}
            >
              {visible.map((d) => {
                const Icon =
                  d.meta?.source === "folder"
                    ? FolderOpen
                    : d.name.endsWith(".csv")
                      ? FileSpreadsheet
                      : FileText;
                return (
                  <button
                    key={d.meta?.fileId ?? d.id}
                    aria-pressed={picked === d.id}
                    disabled={busy}
                    onClick={() => select(d)}
                  >
                    <span className="studio-icon">
                      <Icon size={18} />
                    </span>
                    <span>
                      <b title={d.name}>{d.name}</b>
                      <small>
                        {[label(d), d.kind && formatLabel(d.kind)]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <small className="fh-size">
                      {d.meta?.source === "folder" ? "—" : sizeLabel(d.size)}
                    </small>
                    <small className="fh-time">
                      {timeLabel(d.meta?.modified)}
                    </small>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="fh-slot">
          {current && compact && (
            <div className="fh-detail" key={current.id}>
              <button
                className="soft fh-back"
                ref={back}
                disabled={saving}
                onClick={closeDetail}
              >
                <ChevronLeft size={16} />
                {l("文件列表", "Files")}
              </button>
              <div className="fh-title">
                <h2>{current.name}</h2>
                <div className="fh-tools">
                  {preview && managed && (
                    <div ref={menu} className="fh-options">
                      <button
                        className="soft"
                        aria-label={l("文件操作", "File actions")}
                        aria-expanded={action === "more"}
                        onClick={() =>
                          ask(action === "more" ? undefined : "more")
                        }
                      >
                        <Ellipsis size={18} />
                      </button>
                      {action === "more" && (
                        <div className="fh-menu">
                          <button
                            disabled={preview.busy}
                            onClick={() => {
                              rename(current.name);
                              ask("rename");
                            }}
                          >
                            <Pencil size={15} />
                            {l("重命名", "Rename")}
                          </button>
                          {current.size <= jobLimit && (
                            <button onClick={() => ask("templates")}>
                              <ArrowRight size={15} />
                              {l("选择其他模板", "Choose a different template")}
                            </button>
                          )}
                          <button onClick={() => inspect("usage")}>
                            <Activity size={15} />
                            {l("查看使用情况", "Usage")}
                          </button>
                          <button
                            className="danger"
                            disabled={preview.busy}
                            onClick={() => ask("delete")}
                          >
                            <Trash2 size={15} />
                            {l("删除文件", "Delete file")}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  <button
                    className="soft fh-close"
                    aria-label={l("关闭详情", "Close details")}
                    disabled={saving}
                    onClick={closeDetail}
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>
              <small className="fh-meta">
                {[
                  preview?.busy && l("使用中", "In use"),
                  label(current),
                  current.kind && formatLabel(current.kind),
                  sizeLabel(current.size),
                  current.rows > 0 &&
                    current.rows.toLocaleString() + l(" 行", " rows"),
                  (preview?.modified || current.meta?.modified) &&
                    timeLabel(preview?.modified || current.meta?.modified),
                ]
                  .filter(Boolean)
                  .join("  ·  ")}
              </small>
              {safePath && (
                <div className="fh-location">
                  <code>{safePath}</code>
                  <CopyButton
                    value={safePath}
                    label={l("复制 HDFS 路径", "Copy HDFS path")}
                  />
                </div>
              )}
              {action === "rename" ||
              action === "delete" ||
              action === "usage" ? (
                <div className="fh-confirm">
                  {action === "rename" ? (
                    <label>
                      {l("新文件名", "New name")}
                      <input
                        autoFocus
                        value={name}
                        onChange={(e) => rename(e.target.value)}
                      />
                    </label>
                  ) : action === "delete" ? (
                    <b>
                      {l("确定删除 ", "Delete ")}
                      {current.name}
                      {l(
                        "？原文件无法恢复，已完成的作业记录会保留。",
                        "? This is permanent. Past run records will remain.",
                      )}
                    </b>
                  ) : (
                    <b>
                      {usage == null
                        ? l("正在查询…", "Checking…")
                        : usage
                          ? l(
                              "任务正在使用此文件，结束后可修改。",
                              "File in use. Wait for completion.",
                            )
                          : l("当前没有任务使用此文件。", "No active tasks.")}
                    </b>
                  )}
                  <div className="file-actions">
                    <button className="soft" disabled={saving} onClick={reset}>
                      {action === "usage"
                        ? l("关闭", "Close")
                        : l("取消", "Cancel")}
                    </button>
                    {action !== "usage" && (
                      <button
                        disabled={
                          saving ||
                          (action === "rename" &&
                            (!validFilename(name) || name === current.name))
                        }
                        className={action === "delete" ? "danger" : "primary"}
                        onClick={() => apply(action)}
                      >
                        {saving ? (
                          <LoaderCircle className="busy-icon" size={16} />
                        ) : action === "delete" ? (
                          l("确认删除", "Confirm delete")
                        ) : (
                          l("保存名称", "Save name")
                        )}
                      </button>
                    )}
                  </div>
                </div>
              ) : null}
              {!preview ? (
                detail?.id === picked && detail.error ? (
                  <div className="input-retry">
                    <p role="alert">{detail.error}</p>
                    <button
                      className="soft"
                      onClick={() => {
                        show(undefined);
                        tick((n) => n + 1);
                      }}
                    >
                      {l("重新加载预览", "Retry preview")}
                    </button>
                  </div>
                ) : (
                  <div className="fh-wait" role="status">
                    {l("正在加载文件预览…", "Loading file preview…")}
                  </div>
                )
              ) : (
                <>
                  {preview.runId && (
                    <button
                      className="more fh-source"
                      onClick={() => openRun(preview.runId!)}
                    >
                      {l("查看运行记录", "View run")} · {preview.runName}
                      <ArrowRight size={15} />
                    </button>
                  )}
                  <div className="file-preview">
                    <div className="fh-title">
                      <b>{l("内容预览", "Preview")}</b>
                      {preview.truncated && (
                        <small>{l("部分内容", "Partial")}</small>
                      )}
                    </div>
                    <pre>{preview.text || l("空文件", "Empty file")}</pre>
                  </div>
                  <details className="file-meta">
                    <summary>{l("详细信息", "Details")}</summary>
                    <dl>
                      {[
                        [l("所有者", "Owner"), preview.owner],
                        [l("权限", "Permissions"), preview.permission],
                        [
                          l("最后修改", "Modified"),
                          preview.modified &&
                            new Date(preview.modified).toLocaleString(),
                        ],
                        [l("数据块", "Blocks"), preview.blocks],
                        [
                          l("可用 / 目标副本", "Available / target replicas"),
                          (preview.available ?? "—") +
                            " / " +
                            (preview.replication ?? "—"),
                        ],
                        [l("SHA-256", "SHA-256"), current.sha || "—"],
                        ...(current.seed != null
                          ? [[l("随机种子", "Seed"), current.seed]]
                          : []),
                      ].map(([key, val]) => (
                        <div key={key}>
                          <dt>{key}</dt>
                          <dd>{val ?? "—"}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                  {folder === "inputs" && current.size > jobLimit && (
                    <p>
                      {l(
                        "当前模板只核验不超过 2 MiB 的输入。",
                        "Verified templates accept inputs up to 2 MiB.",
                      )}
                    </p>
                  )}
                  <div className="fh-bottom">
                    <a className="soft" href={download} download>
                      <Download size={15} />
                      {l("下载", "Download")}
                    </a>
                    {register &&
                      current.size > 0 &&
                      current.size <= jobLimit && (
                        <div className="fh-options">
                          <button
                            className="soft"
                            disabled={busy || preview.busy}
                            aria-expanded={action === "templates"}
                            onClick={() =>
                              ask(
                                action === "templates"
                                  ? undefined
                                  : "templates",
                              )
                            }
                          >
                            {saving ? (
                              <LoaderCircle className="busy-icon" size={16} />
                            ) : null}
                            {l("用于作业", "Use for job")}
                            <ArrowRight size={15} />
                          </button>
                          {action === "templates" && (
                            <div className="fh-menu fh-above">
                              {templateIds
                                .filter((id) => !missingHive(binding, id))
                                .map((id) => (
                                  <button
                                    disabled={busy}
                                    key={id}
                                    onClick={() => apply("register", id)}
                                  >
                                    {t(templates[id].label)}{" "}
                                    <small>
                                      {formatLabel(templates[id].input)}
                                    </small>
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>
                      )}
                    {canRun && (
                      <div className="fh-options">
                        <button
                          className="soft"
                          disabled={busy}
                          onClick={() =>
                            choices.length === 1
                              ? start(choices[0], current.id)
                              : ask(
                                  action === "templates"
                                    ? undefined
                                    : "templates",
                                )
                          }
                        >
                          {l("用于作业", "Use for job")}
                          <ArrowRight size={15} />
                        </button>
                        {action === "templates" && (
                          <div className="fh-menu fh-above">
                            {(managed
                              ? templateIds.filter(
                                  (id) => !missingHive(binding, id),
                                )
                              : choices
                            ).map((id) => (
                              <button
                                key={id}
                                onClick={() => start(id, current.id)}
                              >
                                {t(templates[id].label)}{" "}
                                <small>{templates[id].engine}</small>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      </div>
    </section>
    </>
  );
}
