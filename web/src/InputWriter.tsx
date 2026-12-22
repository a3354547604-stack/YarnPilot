import { GlassSelect } from "./GlassSelect";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { FileText, FileUp, LoaderCircle, Upload, X } from "lucide-react";
import {
  inputKinds,
  templates,
  type Template,
  type Dataset,
} from "./templates";
import { t } from "./locale";
import { api, say as l, problem, type Binding } from "./work";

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
export function formatHint(kind: Dataset) {
  switch (kind) {
    case "words":
      return l(
        "按空白分词，保留大小写。",
        "Whitespace separates words. Case is preserved.",
      );
    case "search":
      return l(
        "每行一条搜索记录，统计英文字母和数字组成的词。",
        "One query per line. Terms use Latin letters and digits.",
      );
    case "logs":
      return l(
        "每行填写时间、状态码和路径，如 09:15:00 200 /index。",
        "Time, status and path per line, e.g. 09:15:00 200 /index.",
      );
    case "orders":
      return l(
        "无表头 CSV，依次为订单号、日期、品类、金额（分），如 A1,2026-01-01,book,350。",
        "CSV without header. Order ID, date, category and cents, e.g. A1,2026-01-01,book,350.",
      );
  }
}

export function formatLabel(kind: Dataset) {
  switch (kind) {
    case "words":
      return l("词频文本", "Word count text");
    case "search":
      return l("搜索记录", "Queries");
    case "logs":
      return l("访问日志", "Access log");
    case "orders":
      return l("订单 CSV", "Orders CSV");
  }
}

export function countLabel(template: Template) {
  switch (template) {
    case "wordcount":
      return l("单词总数", "Total words");
    case "keywords":
      return l("搜索词总数", "Total terms");
    case "access":
      return l("有效请求数", "Valid requests");
    case "sales":
    case "daily":
      return l("有效订单数", "Valid orders");
  }
}

export function inputSource(input: InputFile) {
  return input.seed == null
    ? l("文件上传", "Uploaded file")
    : l("生成输入 · 种子 ", "Generated · Seed ") + input.seed;
}
function FilePicker({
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
      <GlassSelect
        value={kind}
        onChange={setKind}
        options={kinds.map((k) => ({ value: k, label: formatLabel(k) }))}
      />
    </label>
  );
}
type WriterProps = {
  binding: Binding;
  fixed?: Dataset;
  busy: boolean;
  perform: (task: () => Promise<void>) => Promise<void>;
  written: (saved: InputFile) => void | Promise<void>;
  clearFeedback: () => void;
};

const maxBytes = 2 * 1024 * 1024;
const validFilename = (name: string) =>
  /^[\p{L}0-9_-][\p{L}0-9_. -]{0,79}$/u.test(name);

export function InputWriter({
  binding,
  fixed,
  busy,
  perform,
  written,
  clearFeedback,
}: WriterProps) {
  const picker = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [kind, setKind] = useState<Dataset>(fixed ?? "words");
  const [generatorKind, setGeneratorKind] = useState<Dataset>(
    fixed ?? "orders",
  );
  const [file, setFile] = useState<File>();
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState(false);
  const [multiple, setMultiple] = useState(false);
  const [pending, setPending] = useState<"upload" | "generate">();
  const hintId = useId();
  const validSize = !!file && file.size > 0 && file.size <= maxBytes;
  const validName = validFilename(name);
  function chooseFile(files?: FileList | null) {
    if (busy) return;
    clearFeedback();
    const next = files?.length === 1 ? files[0] : undefined;
    setMultiple(!!files && files.length > 1);
    setName(next?.name ?? "");
    setFile(next);
    if (picker.current) {
      if (!next) picker.current.value = "";
      else if (files && picker.current.files !== files)
        picker.current.files = files;
    }
  }
  async function write(kind: "upload" | "generate", task: () => Promise<void>) {
    if (busy || pending) return;
    setPending(kind);
    try {
      await perform(task);
    } finally {
      if (mounted.current) setPending(undefined);
    }
  }
  async function upload() {
    if (!file || !validName || !validSize) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (!text.trim() || text.includes("\0")) throw Error();
    } catch {
      throw Error("INVALID_TEXT");
    }
    if (!mounted.current) return;
    let content = "";
    for (let i = 0; i < bytes.length; i += 8192)
      content += String.fromCharCode(...bytes.subarray(i, i + 8192));
    const saved = await api<InputFile>(
      "/data",
      "POST",
      {
        kind,
        name,
        content: btoa(content),
      },
      binding,
    );
    if (!mounted.current) return;
    if (picker.current) picker.current.value = "";
    setFile(undefined);
    setName("");
    await written(saved);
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
    if (mounted.current) await written(saved);
  }
  return (
    <fieldset className="input-writer" disabled={busy}>
      <div className="studio-controls vertical">
        {!fixed && (
          <FilePicker
            label={l("数据格式", "Format")}
            kind={kind}
            setKind={(kind) => {
              clearFeedback();
              setKind(kind);
            }}
          />
        )}
        <small>{formatHint(kind)}</small>
        <div className="local-file">
          <label
            className="file-drop"
            data-dragging={dragging}
            data-disabled={busy}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy && e.dataTransfer.types.includes("Files")) {
                e.dataTransfer.dropEffect = "copy";
                setDragging(true);
              }
            }}
            onDragLeave={(e) => {
              if (
                !(
                  e.relatedTarget instanceof Node &&
                  e.currentTarget.contains(e.relatedTarget)
                )
              )
                setDragging(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length) chooseFile(e.dataTransfer.files);
            }}
          >
            {file ? <FileText size={20} /> : <FileUp size={20} />}
            <span>
              <b>
                {dragging
                  ? l("松开以选择文件", "Drop to select")
                  : (file?.name ??
                    l("选择文件或拖到这里", "Choose a file or drop it here"))}
              </b>
              <small>
                {file
                  ? file.size.toLocaleString() +
                    l(" 字节 · 点击更换", " bytes · Choose another")
                  : l("UTF-8 文本，最大 2 MiB", "UTF-8 text, up to 2 MiB")}
              </small>
            </span>
            <input
              ref={picker}
              type="file"
              aria-label={l("选择本地文件", "Choose a local file")}
              disabled={busy}
              onChange={(e) => chooseFile(e.target.files)}
            />
          </label>
          {file && (
            <button
              className="soft"
              type="button"
              aria-label={l("取消选择文件", "Clear selected file")}
              onClick={() => {
                chooseFile();
                picker.current?.focus();
              }}
            >
              <X size={16} />
            </button>
          )}
        </div>
        {multiple && (
          <small role="alert">
            {l(
              "一次只能上传一个文件，请重新选择。",
              "Choose just one file at a time.",
            )}
          </small>
        )}
        {file && !validSize && (
          <small role="alert">
            {l(
              "请选择非空、大小不超过 2 MiB 的文件。",
              "Choose a non-empty file up to 2 MiB.",
            )}
          </small>
        )}
        {file && validSize && (
          <div className="upload-name choice-summary">
            <label>
              {l("HDFS 文件名", "HDFS file name")}
              <input
                value={name}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={!validName}
                aria-describedby={hintId}
                onChange={(e) => {
                  clearFeedback();
                  setName(e.target.value);
                }}
              />
            </label>
            <small id={hintId} role={validName ? undefined : "alert"}>
              {validName
                ? l(
                    "同名文件会生成新版本，本地文件不受影响。",
                    "A matching name creates a new version. Your local file stays unchanged.",
                  )
                : l(
                    "限 1 至 80 个字符，可用文字、数字、下划线、短横线、点和空格。开头不能是点或空格。",
                    "Use 1–80 letters, digits, underscores, hyphens, dots or spaces. Do not start with a dot or space.",
                  )}
            </small>
          </div>
        )}
      </div>
      <button
        type="button"
        className="primary"
        disabled={busy || !validName || !validSize}
        onClick={() => write("upload", upload)}
      >
        {pending === "upload" ? (
          <>
            <LoaderCircle className="busy-icon" size={16} />
            {l("正在写入 HDFS…", "Writing to HDFS…")}
          </>
        ) : (
          <>
            <Upload size={16} />
            {l("上传至 HDFS", "Upload to HDFS")}
          </>
        )}
      </button>
      {fixed !== "words" && (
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
              event.stopPropagation();
              if (busy) return;
              const data = new FormData(event.currentTarget);
              void write("generate", () => generate(data));
            }}
          >
            {!fixed && (
              <div className="studio-controls vertical">
                <FilePicker
                  label={l("生成格式", "Input format")}
                  kind={generatorKind}
                  setKind={setGeneratorKind}
                  kinds={inputKinds.filter((k) => k !== "words")}
                />
              </div>
            )}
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
              {pending === "generate"
                ? l("正在生成并写入…", "Generating…")
                : l("生成并写入 HDFS", "Generate in HDFS")}
            </button>
          </form>
        </details>
      )}
    </fieldset>
  );
}

export function AddInput({
  template,
  open = true,
  binding,
  written,
  close,
}: Pick<WriterProps, "binding" | "written"> & {
  template?: Template;
  open?: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  useLayoutEffect(() => {
    if (!open) return;
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, [open]);
  async function perform(task: () => Promise<void>) {
    setBusy(true);
    fail("");
    try {
      await task();
    } catch (e) {
      fail(problem(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="studio live-work add-input"
      aria-labelledby="add-input-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="row">
        <h2 id="add-input-title">
          {template
            ? l("添加输入", "Add input") + " · " + t(templates[template].label)
            : l("添加输入文件", "Add an input file")}
        </h2>
        <button
          type="button"
          disabled={busy}
          aria-label={
            template
              ? l("关闭", "Close")
              : l("收起上传表单", "Hide upload form")
          }
          onClick={close}
        >
          <X size={16} />
        </button>
      </div>
      <p>
        {binding.actor} · {binding.target.root}
        <br />
        {l(
          "写入后会选中新版本，作业仍需单独确认。",
          "The new version will be selected. Running jobs requires a separate confirmation.",
        )}
      </p>
      <InputWriter
        binding={binding}
        fixed={template ? templates[template].input : undefined}
        busy={busy}
        perform={perform}
        written={written}
        clearFeedback={() => fail("")}
      />
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
