import { GlassSelect } from "./GlassSelect";
import { useEffect, useRef, useState } from "react";
import {
  KeyRound,
  ShieldCheck,
  RefreshCw,
  Terminal,
  Pencil,
} from "lucide-react";
import { api, problem, say as l, type Binding, type Target } from "./work";
import type { Check } from "./settings";

function Capabilities({
  client,
  check,
  enabled,
  changed,
  failed,
}: {
  client: Binding;
  check: Check | null;
  enabled: boolean;
  changed: boolean;
  failed: boolean;
}) {
  const [archive, setArchive] = useState<string>("unknown");
  useEffect(() => {
    let current = true;
    setArchive("unknown");
    if (enabled)
      api<{ config: { paused: boolean; cluster: string } | null }>("/hbase")
        .then((x) => {
          if (current)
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
  }, [enabled, client.cluster, client.checked]);
  const readable = check?.status === "READABLE";
  const unavailable = changed || failed;
  const yes = (s: string) => client.info[s] === "yes";
  const wait = failed
    ? l("检查失败", "Check failed")
    : l("待检查", "Unchecked");

  const list = [
    [
      "ResourceManager",
      readable
        ? l("集群信息可读", "Cluster ID read")
        : check
          ? l("检查地址和权限", "Check URL and access")
          : l("未检查", "Not checked"),
      readable,
    ],
    [
      "HDFS",
      unavailable
        ? wait
        : yes("readable") && yes("writable")
          ? l("目录可读写", "Directory access")
          : l("检查目录权限", "Check permissions"),
      !unavailable && yes("readable") && yes("writable"),
    ],
    [
      l("MapReduce 与实验", "MapReduce & experiments"),
      unavailable
        ? wait
        : client.ready
          ? enabled
            ? l("客户端已启用", "Client enabled")
            : l("待启用", "Ready to enable")
          : l("检查依赖", "Check tools"),
      enabled,
    ],
    [
      "Hive CLI",
      unavailable
        ? wait
        : yes("hive")
          ? l("命令可用", "Command found")
          : l("未检测到，可选", "Optional, not found"),
      !unavailable && yes("hive"),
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
      enabled && archive === "configured",
    ],
  ] as const;
  return (
    <div className="capabilities" aria-live="polite">
      <h3>{l("服务检查", "Service checks")}</h3>
      <dl>
        {list.map(([title, text, pass]) => (
          <div key={title} data-pass={!!pass}>
            <dt>{title}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
      {!unavailable && (
        <small>
          {l("客户端检查时间", "Client checked")} ·{" "}
          {new Date(client.checked).toLocaleString()}
        </small>
      )}
      {!unavailable && !client.ready && (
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
          "检查不会提交作业。队列权限以实际提交结果为准。",
          "Checks do not submit jobs. Queue access is verified on submission.",
        )}
      </p>
      {enabled && (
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
export type ClientAction = "configure" | "recheck" | null;

export function Client({
  url,
  profile,
  setup,
  active,
  check,
  onSaved,
  onVerified,
  onHandled,
  resume,
}: {
  url: string;
  profile: string;
  setup: ClientAction;
  active: Binding | null;
  check: Check | null;
  onSaved: (binding: Binding | null) => void;
  onVerified: (binding: Binding) => void;
  onHandled: () => void;
  resume?: { title: string; open: () => void };
}) {
  const initial = active?.target ?? {
    mode: "ssh" as const,
    host: "",
    port: 22,
    user: "",
    key: "",
    manager: url,
    root: "",
  };
  const section = useRef<HTMLElement>(null);
  const disableButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(setup === "configure");
  const [confirm, setConfirm] = useState(false);
  const [draft, setDraft] = useState<Target>(initial);
  const [probe, setProbe] = useState<Binding | null>(null);
  const [busy, setBusy] = useState<"check" | "save" | "disable" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<"saved" | "disabled" | null>(null);
  const current = probe ?? active;
  const compact = !editing && !active;
  const cluster = check?.clusterId;
  const changed = !!(active && cluster && cluster !== active.cluster);
  const canEnable = probe?.ready && (!cluster || probe.cluster === cluster);
  const needsSave =
    active &&
    probe &&
    (changed ||
      probe.fs !== active.fs ||
      probe.actor !== active.actor ||
      probe.info?.hive !== active.info?.hive ||
      probe.info?.hadoop !== active.info?.hadoop);
  function reveal() {
    requestAnimationFrame(() => {
      section.current?.scrollIntoView({ block: "start" });
      section.current?.focus({ preventScroll: true });
    });
  }
  useEffect(() => {
    if (!setup) return;
    onHandled();
    reveal();
    if (setup === "recheck" && active) void run("check");
  }, [setup]);
  function edit(p: Partial<Target>) {
    setDraft({ ...draft, ...p });
    setProbe(null);
    setError("");
    setNotice(null);
    setConfirm(false);
  }
  function toggleForm(open: boolean) {
    if (busy) return;
    edit(initial);
    setEditing(open);
    reveal();
  }
  function cancelDisable() {
    if (busy) return;
    setConfirm(false);
    setError("");
    requestAnimationFrame(() => disableButton.current?.focus());
  }
  async function run(action: "check" | "save" | "disable") {
    if (busy) return;
    if (action === "save" && (probe || changed) && !canEnable) return;
    setBusy(action);
    setError("");
    setNotice(null);
    try {
      if (action === "disable") {
        if (!active || !confirm) return;
        await api("/client", "DELETE", undefined, active);
        onSaved(null);
        setNotice("disabled");
      } else {
        const save = action === "save";
        const result = await api<Binding>(
          save ? "/client" : "/client/check",
          save ? "PUT" : "POST",
          draft,
          save ? (active ?? undefined) : undefined,
          undefined,
          save
            ? { profile, cluster: probe?.cluster ?? cluster ?? active?.cluster }
            : undefined,
        );
        if (result.profile !== profile) throw Error("SOURCE_CHANGED");
        onVerified(result);
        if (!save) {
          setProbe(result);
          return;
        }
        onSaved(result);
        setNotice("saved");
      }
      setEditing(false);
      setProbe(null);
      setConfirm(false);
      reveal();
    } catch (e) {
      if (action !== "disable") setProbe(null);
      setError(problem(e));
    } finally {
      setBusy(null);
    }
  }
  function field(key: Exclude<keyof Target, "mode">, title: string) {
    return (
      <label>
        {title}
        <input
          name={key}
          type={key === "port" ? "number" : "text"}
          {...(key === "port" && { min: 1, max: 65535 })}
          required
          placeholder={
            key === "root"
              ? "/user/team/yarnpilot"
              : key === "manager"
                ? "https://rm.example.org"
                : undefined
          }
          autoComplete="off"
          spellCheck={false}
          value={key === "port" ? draft.port || "" : draft[key]}
          onChange={(e) =>
            edit({
              [key]: key === "port" ? Number(e.target.value) : e.target.value,
            })
          }
        />
      </label>
    );
  }
  const pending = canEnable && (editing || needsSave);
  const status =
    error && !editing && !changed
      ? l("检查失败", "Check failed")
      : pending
        ? l("待确认启用", "Awaiting confirmation")
        : !active
          ? l("未配置", "Not configured")
          : changed
            ? l("需要重新检查", "Recheck required")
            : l("已配置", "Configured");
  const verify = (
    <button
      className="primary"
      type="button"
      disabled={!!busy || !canEnable}
      onClick={() => run("save")}
    >
      <ShieldCheck size={16} />
      {l("确认启用", "Confirm and enable")}
    </button>
  );
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-labelledby="client-title"
      data-glass=".55"
      className="panel studio work-client"
    >
      <div className="row">
        <h2 id="client-title">
          <Terminal size={20} />
          {l("作业客户端", "Job client")}
        </h2>
        <span
          className={
            "badge " +
            (pending || !active
              ? "blue"
              : changed || (!!error && !editing)
                ? "amber"
                : "green")
          }
        >
          {status}
        </span>
      </div>
      <div
        className={compact ? "access-layout compact-client" : "access-layout"}
      >
        <div>
          {changed && active && (
            <div className="client-change" role="status">
              <b>{l("集群 ID 已变化", "Cluster ID changed")}</b>
              <code>
                {active.cluster} → {cluster}
              </code>
              <p>
                {l(
                  "请核对新集群和工作目录。确认启用后才能提交新作业，历史记录会保留。",
                  "Verify the new cluster and workspace before enabling submissions. Existing history is preserved.",
                )}
              </p>
            </div>
          )}
          {!editing ? (
            active ? (
              <>
                <dl className="client-summary">
                  <div>
                    <dt>{l("执行方式", "Execution")}</dt>
                    <dd>
                      {active.target.mode === "local"
                        ? l("本地客户端", "Local client")
                        : "SSH"}{" "}
                      · {probe?.actor ?? active.actor}
                      {active.target.mode === "ssh" && "@" + active.target.host}
                    </dd>
                  </div>
                  <div>
                    <dt>{l("工作目录", "Workspace")}</dt>
                    <dd>
                      <code>
                        {probe?.fs || active.fs}
                        {active.target.root}
                      </code>
                    </dd>
                  </div>
                </dl>
                <div className="file-actions">
                  {resume &&
                    !changed &&
                    !needsSave &&
                    !error &&
                    active.ready && (
                      <button
                        className="primary"
                        type="button"
                        disabled={!!busy}
                        onClick={resume.open}
                      >
                        {l("返回", "Return to ")}
                        {resume.title}
                      </button>
                    )}
                  {needsSave && canEnable && verify}
                  <button
                    type="button"
                    className={changed && !canEnable ? "primary" : "soft"}
                    disabled={!!busy}
                    onClick={() => run("check")}
                  >
                    <RefreshCw size={15} />
                    {l("重新检查", "Recheck")}
                  </button>
                  <button
                    type="button"
                    className="soft"
                    disabled={!!busy}
                    onClick={() => toggleForm(true)}
                  >
                    <Pencil size={15} />
                    {l("编辑配置", "Edit configuration")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <p>
                  {l(
                    "需要管理 HDFS 文件、提交作业或运行实验时，再配置本地或 SSH 客户端。",
                    "Configure a local or SSH client when you need to manage HDFS files, submit jobs or run experiments.",
                  )}
                </p>
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() => toggleForm(true)}
                >
                  {l("配置作业客户端", "Set up job client")}
                </button>
              </>
            )
          ) : (
            <>
              <p>
                {draft.mode === "ssh"
                  ? l(
                      "SSH 需要预先登记主机公钥和专用密钥。",
                      "SSH requires a pinned host and a dedicated key.",
                    )
                  : l(
                      "本地执行需要 Bash 和可用的 Hadoop 命令。",
                      "Local execution requires Bash and the Hadoop commands.",
                    )}
              </p>
              {active && (
                <p>
                  {l(
                    "启用新配置前，原配置继续生效。",
                    "The saved configuration stays in effect until you enable a replacement.",
                  )}
                </p>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && !confirm) void run("check");
                }}
              >
                <fieldset
                  disabled={!!busy || confirm}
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
                    <button type="submit" className="soft">
                      <KeyRound size={16} />
                      {l("环境检查", "Check environment")}
                    </button>
                    {probe || changed ? (
                      canEnable && verify
                    ) : (
                      <button
                        className="primary"
                        type="button"
                        onClick={(e) => {
                          if (e.currentTarget.form?.reportValidity())
                            void run("save");
                        }}
                      >
                        <ShieldCheck size={16} />
                        {l("检查并启用", "Verify and enable")}
                      </button>
                    )}
                    <button
                      type="button"
                      className="more"
                      onClick={() => toggleForm(false)}
                    >
                      {l("取消编辑", "Cancel editing")}
                    </button>
                  </div>
                </fieldset>
              </form>
              {active && (
                <div className="client-disable">
                  {!confirm ? (
                    <button
                      ref={disableButton}
                      className="more remove"
                      disabled={!!busy}
                      onClick={() => {
                        setConfirm(true);
                        setError("");
                      }}
                    >
                      {l("停用作业客户端", "Disable job client")}
                    </button>
                  ) : (
                    <div
                      className="client-confirm"
                      role="group"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          cancelDisable();
                        }
                      }}
                      aria-label={l("停用作业客户端", "Disable job client")}
                    >
                      <p>
                        {l(
                          "停用后仍可监控集群、查看运行记录和实验报告。已有文件会保留，未保存的作业和实验草稿会清空。上传文件和提交作业需重新配置客户端。",
                          "Monitoring, files, run history and reports are kept. Unsaved job and experiment drafts will be cleared. Configure a client again to upload files or submit jobs.",
                        )}
                      </p>
                      <div className="file-actions">
                        <button
                          autoFocus
                          className="soft"
                          disabled={!!busy}
                          onClick={cancelDisable}
                        >
                          {l("取消", "Cancel")}
                        </button>
                        <button
                          className="more remove"
                          disabled={!!busy}
                          onClick={() => run("disable")}
                        >
                          {l("确认停用", "Confirm disable")}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {busy ? (
            <p role="status">
              {busy === "disable"
                ? l("正在停用…", "Disabling…")
                : l("正在检查客户端…", "Checking client…")}
            </p>
          ) : error ? (
            <p role="alert">{error}</p>
          ) : probe ? (
            <p role="status">
              {!probe.ready
                ? l(
                    "请核对缺少的依赖和工作目录权限。",
                    "Check the required tools and directory permissions.",
                  )
                : editing || needsSave
                  ? l(
                      "检查通过，尚未启用新配置。",
                      "Checks passed. The new configuration is not enabled yet.",
                    )
                  : l(
                      "检查通过，当前配置可继续使用。",
                      "Checks passed. You can keep using this configuration.",
                    )}
            </p>
          ) : (
            notice && (
              <p role="status">
                {notice === "disabled"
                  ? l(
                      "已停用作业客户端，记录已保留。",
                      "Client disabled. History is preserved.",
                    )
                  : l("作业客户端已启用。", "Job client enabled.")}
              </p>
            )
          )}
        </div>
        {!compact &&
          (editing && !probe ? (
            <aside className="capabilities client-hints">
              <h3>{l("配置说明", "Configuration help")}</h3>
              <b>{l("HDFS 工作目录", "HDFS workspace")}</b>
              <p>
                {l(
                  "填写已存在且运行用户可读写的专用目录，至少两级，例如 /user/team/yarnpilot。无需填写 hdfs:// 前缀。",
                  "Use an existing dedicated directory with read and write access, at least two levels deep, such as /user/team/yarnpilot. Omit the hdfs:// prefix.",
                )}
              </p>
              <b>ResourceManager</b>
              <p>
                {l(
                  "填写从执行环境访问的根地址。如果客户端运行在虚拟机或容器里，请确认地址在该环境中可达。",
                  "Enter a root URL reachable from the execution environment, including inside a VM or container.",
                )}
              </p>
              <b>{l("环境检查", "Check environment")}</b>
              <p>
                {l(
                  "只检查集群、依赖和目录权限，不会启用新配置或提交作业。",
                  "Checks cluster identity, tools and directory access without enabling a new configuration or submitting jobs.",
                )}
              </p>
            </aside>
          ) : (
            current && (
              <Capabilities
                client={current}
                check={check}
                enabled={
                  !!active &&
                  !editing &&
                  !changed &&
                  !needsSave &&
                  !error &&
                  current?.ready === true
                }
                changed={changed && !probe}
                failed={!!error && !confirm}
              />
            )
          ))}
      </div>
    </section>
  );
}
