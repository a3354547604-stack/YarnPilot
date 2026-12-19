import { useEffect, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { api, problem, say as l, type Binding, type Target } from "./work";
export function Client({
  url,
  onSaved,
}: {
  url: string;
  onSaved: (binding: Binding) => void;
}) {
  const [draft, setDraft] = useState<Target>({
    mode: "ssh",
    host: "",
    port: 22,
    user: "",
    key: "",
    manager: url,
    root: "",
  });
  const [binding, setBinding] = useState<Binding | null>(null);
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    api<Binding | null>("/client")
      .then((b) => {
        if (!gone && b) {
          setDraft(b.target);
          setBinding(b);
          setSaved(true);
        }
      })
      .catch((e) => setError(problem(e)))
      .finally(() => setBusy(false));
    return () => {
      gone = true;
    };
  }, []);
  function edit(p: Partial<Target>) {
    setDraft({ ...draft, ...p });
    setBinding(null);
    setError("");
    setSaved(false);
  }
  async function run(save: boolean) {
    setBusy(true);
    setError("");
    setSaved(false);
    setBinding(null);
    try {
      const checked = await api<Binding>(
        save ? "/client" : "/client/check",
        save ? "PUT" : "POST",
        draft,
      );
      setBinding(checked);
      if (save) onSaved(checked);
      setSaved(save);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
  function field(key: Exclude<keyof Target, "mode">, title: string) {
    return (
      <label>
        {title}
        <input
          name={key}
          type={key === "port" ? "number" : "text"}
          required
          autoComplete="off"
          value={draft[key]}
          onChange={(e) =>
            edit({
              [key]: key === "port" ? Number(e.target.value) : e.target.value,
            })
          }
        />
      </label>
    );
  }
  return (
    <section data-glass=".55" className="panel studio work-client">
      <div className="row">
        <h2>{l("作业客户端", "Job client")}</h2>
        <span className="badge blue">
          {draft.mode === "ssh" ? "SSH" : l("本地", "Local")}
        </span>
      </div>
      <p>
        {l(
          "仅用于真实数据和作业。主机公钥与专用私钥由本机配置，页面只保存密钥别名。",
          "Live jobs and data only. Pin the host and provision a key locally. Only the alias is saved.",
        )}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(true);
        }}
      >
        <fieldset
          disabled={busy}
          style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
        >
          <div className="studio-controls">
            <label>
              {l("执行方式", "Execution")}
              <select
                value={draft.mode}
                onChange={(e) =>
                  edit({ mode: e.target.value as Target["mode"] })
                }
              >
                <option value="ssh">SSH</option>
                <option value="local">{l("本地客户端", "Local client")}</option>
              </select>
            </label>
            {field("root", l("HDFS 专用工作目录", "Dedicated HDFS workspace"))}
            {draft.mode === "ssh" && (
              <>
                {field("host", l("SSH 主机", "SSH host"))}
                {field("port", l("端口", "Port"))}
                {field("user", l("运行用户", "User"))}
                {field("key", l("密钥别名", "Key alias"))}
              </>
            )}
            {field(
              "manager",
              l(
                "客户端可访问的 ResourceManager 地址",
                "ResourceManager URL on client",
              ),
            )}
          </div>
          <div className="file-actions">
            <button type="button" className="soft" onClick={() => run(false)}>
              <KeyRound size={16} />
              {l("环境检查", "Check environment")}
            </button>
            <button className="primary">
              <ShieldCheck size={16} />
              {l("检查并启用", "Verify and enable")}
            </button>
          </div>
        </fieldset>
      </form>
      {busy && (
        <p role="status">{l("正在读取客户端信息…", "Checking client…")}</p>
      )}
      {error && <p role="alert">{error}</p>}
      {binding && (
        <div className="result" role="status">
          <b>
            {saved
              ? l("已启用", "Enabled")
              : binding.ready
                ? l("检查通过，尚未保存", "Verified, not saved")
                : l("请检查缺失项", "Check missing items")}
          </b>{" "}
          · {binding.actor} · {binding.fs} · {binding.cluster} ·{" "}
          {new Date(binding.checked).toLocaleString()}
          <p>
            {binding.info.java} · {binding.info.hadoop}
          </p>
          <div className="file-actions">
            {[
              "javac",
              "hdfs",
              "yarn",
              "hive",
              "home",
              "readable",
              "writable",
            ].map((key) => (
              <span
                key={key}
                className={"badge " + (binding.info[key] ? "green" : "amber")}
              >
                {key} {binding.info[key] ? "✓" : "—"}
              </span>
            ))}
          </div>
          {saved && (
            <a className="more" href="?source=live#data">
              {l("打开真实数据管理 →", "Open live data →")}
            </a>
          )}
        </div>
      )}
    </section>
  );
}
