import { GlassSelect } from "./GlassSelect";
import { useEffect, useRef, useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { api, problem, say as l, type Binding, type Target } from "./work";
import type { Check } from "./settings";

function Capabilities({
  client,
  check,
  enabled,
}: {
  client: Binding | null;
  check: Check | null;
  enabled: boolean;
}) {
  const [archive, setArchive] = useState<string>("unknown");
  useEffect(() => {
    let current = true;
    setArchive("unknown");
    if (enabled)
      api<{ config: { paused: boolean; cluster: string } | null }>("/hbase")
        .then((x) => {
          if (current && client?.checked)
            setArchive(
              !x.config
                ? "off"
                : x.config.cluster !== client.cluster
                  ? "unknown"
                  : x.config.paused
                    ? "paused"
                    : "configured",
            );
        })
        .catch(() => {
          if (current) setArchive("unknown");
        });
    return () => {
      current = false;
    };
  }, [enabled, client?.checked]);
  const readable = check?.status === "READABLE";
  const changed = readable && client && check.clusterId !== client.cluster;
  const yes = (s: string) => client?.info[s] === "yes";
  const next = l("需作业客户端", "Client required");
  const wait = l("待检查", "Unchecked");
  const ok = l("检查通过", "Verified");
  const list = [
    [
      "ResourceManager",
      readable
        ? l("集群信息可读", "Cluster ID read")
        : l("检查地址和权限", "Check URL and access"),
      readable,
    ],
    [
      "HDFS",
      !client
        ? next
        : yes("readable") && yes("writable")
          ? l("目录可读写", "Directory access")
          : l("检查目录权限", "Check permissions"),
      client && yes("readable") && yes("writable"),
    ],
    [
      l("MapReduce 与实验", "MapReduce & experiments"),
      !client
        ? next
        : changed
          ? l("集群已变更", "Cluster changed")
          : client.ready
            ? enabled
              ? l("客户端已启用", "Client enabled")
              : l("待启用", "Ready to enable")
            : l("检查依赖", "Check tools"),
      client?.ready && !changed,
    ],
    [
      "Hive CLI",
      !client
        ? next
        : yes("hive")
          ? l("命令可用", "Command found")
          : l("未检测到，可选", "Optional, not found"),
      yes("hive"),
    ],
    [
      "HBase",
      !enabled
        ? l("单独配置", "Separate setup")
        : archive === "configured"
          ? l("已配置", "Configured")
          : archive === "paused"
            ? l("同步暂停", "Paused")
            : archive === "off"
              ? l("未配置，可选", "Optional, off")
              : wait,
      archive === "configured",
    ],
  ] as const;
  return (
    <div className="capabilities" aria-live="polite">
      <h3>{l("③ 能力检查", "③ Capabilities")}</h3>
      <dl>
        {list.map(([title, text, pass]) => (
          <div key={title} data-pass={!!pass}>
            <dt>{title}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {changed && (
        <p role="alert">
          {l(
            "当前集群编号与客户端不一致，请重新核对并启用。",
            "Cluster IDs differ. Check the client and enable it again.",
          )}
        </p>
      )}
      {client && (
        <small>
          {l("客户端检查时间", "Client checked")} ·{" "}
          {new Date(client.checked).toLocaleString()} · {client.actor} ·{" "}
          {client.fs}
        </small>
      )}
      {client && !client.ready && (
        <p>
          {l("请在客户端上检查以下项目", "Check on the client")}　
          {[
            "java",
            "hadoop",
            "javac",
            "jar",
            "hdfs",
            "yarn",
            "base64",
            "nohup",
            "sha256sum",
            "home",
            "readable",
            "writable",
          ]
            .filter(
              (k) =>
                !client.info[k] || (!["java", "hadoop"].includes(k) && !yes(k)),
            )
            .join(" · ")}
        </p>
      )}
      <p>
        {l(
          "显示最近检查和配置状态，检查不会提交作业。队列权限以实际提交结果为准。",
          "Last checks and configuration only. No jobs submitted. Queue access is verified on submission.",
        )}
      </p>
      {enabled && !changed && (
        <div className="file-actions">
          <a href="#jobs" className="more">
            {l("新建作业 →", "New job →")}
          </a>
          <a href="#data" className="more">
            {l("打开数据管理 →", "Open data →")}
          </a>
          <a className="more" href="#metrics">
            {l("检查 HBase →", "Check HBase →")}
          </a>
        </div>
      )}
    </div>
  );
}
export function Client({
  url,
  setup,
  active,
  check,
  onSaved,
}: {
  url: string;
  setup: boolean;
  active: Binding | null;
  check: Check | null;
  onSaved: (binding: Binding | null) => void;
}) {
  const [jobs, setJobs] = useState(setup || !!active);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (setup) section.current?.scrollIntoView({ block: "start" });
  }, [setup]);
  const [confirm, setConfirm] = useState(false);
  const [draft, setDraft] = useState<Target>(
    active?.target ?? {
      mode: "ssh",
      host: "",
      port: 22,
      user: "",
      key: "",
      manager: url,
      root: "",
    },
  );
  const [binding, setBinding] = useState<Binding | null>(active);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(!!active);
  const [error, setError] = useState("");
  async function disable() {
    if (!active || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/client", "DELETE", undefined, active);
      onSaved(null);
      setBinding(null);
      setSaved(false);
      setJobs(false);
      setConfirm(false);
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  }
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
    <section
      ref={section}
      data-glass=".55"
      className="panel studio work-client"
    >
      <div className="row">
        <h2>{l("② 接入方式", "② Access")}</h2>
        <div
          className="workspace-switch"
          role="group"
          aria-label={l("接入方式", "Access")}
        >
          <button
            disabled={busy}
            aria-pressed={!jobs}
            onClick={() => (active ? setConfirm(true) : setJobs(false))}
          >
            {l("仅监控", "Monitor only")}
          </button>
          <button
            disabled={busy}
            aria-pressed={jobs}
            onClick={() => {
              setConfirm(false);
              setJobs(true);
            }}
          >
            {l("监控与作业管理", "Monitor & run jobs")}
          </button>
        </div>
      </div>
      {confirm && (
        <div className="confirm">
          <p>
            {l(
              "停用作业客户端后只保留监控。输入与历史记录会保留，重新启用后可查看。",
              "Disable the job client and keep monitoring? Inputs and history remain available after enabling it again.",
            )}
          </p>
          <button
            className="soft"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            {l("取消", "Cancel")}
          </button>
          <button className="more remove" disabled={busy} onClick={disable}>
            {l("确认停用", "Disable client")}
          </button>
        </div>
      )}
      <div className="access-layout">
        <div>
          {!jobs ? (
            <p>
              {l(
                "已选择只读监控。无需 SSH 即可查看集群。要在 HDFS 写入文件或提交真实任务，请选择「监控与作业管理」。",
                "Read-only monitoring requires no SSH. Choose Monitor & run jobs to write to HDFS or submit tasks.",
              )}
            </p>
          ) : (
            <>
              <h3>{l("作业客户端", "Job client")}</h3>
              <p>
                {l(
                  "填写客户端所在环境能访问的地址。内外网地址可以不同，集群编号必须相同。SSH 需预先配置主机公钥和专用密钥。本地模式需可用的 Bash 和 Hadoop 客户端。",
                  "Use the client's network address for the same cluster. SSH needs a pinned host and dedicated key. Local mode requires Bash and a Hadoop client.",
                )}
              </p>
              {active && !saved && (
                <p>
                  {l(
                    "当前设置仍在使用，启用新配置后才会替换。",
                    "Your previous client remains active until you enable a replacement.",
                  )}
                </p>
              )}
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
                      <GlassSelect<Target["mode"]>
                        value={draft.mode}
                        onChange={(mode) =>
                          edit({ mode, port: draft.port || 22 })
                        }
                        options={[
                          { value: "ssh", label: "SSH" },
                          {
                            value: "local",
                            label: l("本地客户端", "Local client"),
                          },
                        ]}
                      />
                    </label>
                    {field(
                      "root",
                      l("HDFS 专用工作目录", "Dedicated HDFS workspace"),
                    )}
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
                    <button
                      type="button"
                      className="soft"
                      onClick={() => run(false)}
                    >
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
            </>
          )}
          {busy && (
            <p role="status">{l("正在读取客户端信息…", "Checking client…")}</p>
          )}
          {error && jobs && <p role="alert">{error}</p>}
        </div>
        <Capabilities
          client={jobs ? binding : null}
          check={check}
          enabled={saved && jobs}
        />
      </div>
    </section>
  );
}
