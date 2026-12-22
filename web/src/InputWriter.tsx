import { useLayoutEffect, useRef, useState } from "react";
import { Upload, X } from "lucide-react";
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
function formatHint(kind: Dataset) {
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
      <select value={kind} onChange={(e) => setKind(e.target.value as Dataset)}>
        {kinds.map((k) => (
          <option value={k} key={k}>
            {formatLabel(k)}
          </option>
        ))}
      </select>
    </label>
  );
}
type WriterProps = {
  binding: Binding;
  fixed?: Dataset;
  busy: boolean;
  perform: (task: () => Promise<void>) => Promise<void>;
  written: (saved: InputFile) => void | Promise<void>;
};

export function InputWriter({
  binding,
  fixed,
  busy,
  perform,
  written,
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
    if (!mounted.current) return;
    if (picker.current) picker.current.value = "";
    setFile(undefined);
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
            setKind={setKind}
          />
        )}
        <small>{formatHint(kind)}</small>
        <label>
          {l("本地文件（UTF-8，最大 2 MiB）", "UTF-8 file up to 2 MiB")}
          <input
            ref={picker}
            type="file"
            disabled={busy}
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </label>
      </div>
      <button
        type="button"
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
              void perform(() => generate(data));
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
              {l("生成并写入 HDFS", "Generate in HDFS")}
            </button>
          </form>
        </details>
      )}
    </fieldset>
  );
}

export function AddInput({
  template,
  binding,
  written,
  close,
}: Pick<WriterProps, "binding" | "written"> & {
  template: Template;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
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
          {l("添加输入", "Add input")} · {t(templates[template].label)}
        </h2>
        <button
          type="button"
          disabled={busy}
          aria-label={l("关闭", "Close")}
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
        fixed={templates[template].input}
        busy={busy}
        perform={perform}
        written={written}
      />
      {busy && <p role="status">{l("正在写入 HDFS…", "Writing to HDFS…")}</p>}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
