import { useState, useRef, type ReactNode } from "react";
import "./connection.css";
import {
  CheckCircle2,
  CircleAlert,
  Link2,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { t } from "./locale";
import { say as l, localStamp } from "./work";
import { descriptions, offline, type Config } from "./settings";

export function Feedback({ config: c }: { config: Config }) {
  if (offline || (!c.loadFailed && !c.failedPrefs)) return null;
  return (
    <div className="warning row" role="alert">
      {c.loadFailed
        ? t("Unable to load settings. Check the local service.")
        : t("Preferences not saved.")}
      <button
        className="primary"
        disabled={c.loading}
        onClick={() =>
          c.loadFailed ? c.load() : c.failedPrefs && c.persist(c.failedPrefs)
        }
      >
        <RefreshCw size={15} />
        {t("Retry")}
      </button>
    </div>
  );
}

export function Connection({
  config: c,
  check,
  source,
  children,
}: {
  config: Config;
  check: Config["check"];
  source?: "client" | "sample";
  children?: ReactNode;
}) {
  const [confirm, setConfirm] = useState(false);
  const clear = useRef<HTMLButtonElement>(null);
  function cancelClear() {
    setConfirm(false);
    requestAnimationFrame(() => clear.current?.focus({ preventScroll: true }));
  }
  const { profile, draft, dirty, error, busy } = c;
  const locked = !!busy || c.loading || c.loadFailed;
  const canSave = dirty || !profile;
  const failure =
    error?.field === "name"
      ? t("Enter a name of 1 to 64 characters.")
      : error?.field === "url"
        ? t(
            "Enter an HTTP or HTTPS root URL without credentials, path or query.",
          )
        : error?.code === "RUN_ACTIVE"
          ? l(
              "仍有作业未结束，请在「运行记录」核对状态后再更换或清除连接。",
              "Check Run history and wait for all jobs to finish before changing or clearing the connection.",
            )
          : error?.code === "EXPERIMENT_ACTIVE"
            ? l(
                "请先停止实验或自动优化，或等待执行结束。",
                "Stop the experiment or optimization, or wait for it to finish.",
              )
            : error?.code === "STORAGE_UNAVAILABLE"
              ? t("Database unavailable. Check the data directory and retry.")
              : t("Service unavailable. Check YarnPilot and retry.");
  const success = check?.status === "READABLE";
  return (
    <section className="panel connection" data-glass=".56">
      <div className="row">
        <h2 className="flex items-center gap-2">
          <Link2 size={20} />
          {t("Connection settings")}
        </h2>
        <span
          className={
            "badge " +
            (offline ? "blue" : dirty ? "amber" : profile ? "green" : "blue")
          }
        >
          {offline
            ? t("Service unavailable")
            : c.loading
              ? t("Reading settings…")
              : c.loadFailed
                ? t("Unsaved")
                : dirty
                  ? t("Unsaved")
                  : profile
                    ? t("Saved")
                    : t("Not configured")}
        </span>
      </div>
      {offline ? (
        <p className="description">
          {t(
            "Open the local YarnPilot service to save settings and test a cluster.",
          )}
        </p>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!locked && !confirm) void c.submit(canSave ? "save" : "test");
          }}
        >
          <p className="description">
            {profile && dirty
              ? l(
                  "保存前，监控仍使用原连接。测试连接不会替换已保存的设置。",
                  "Monitoring uses the saved connection until you save changes. Testing does not replace it.",
                )
              : l(
                  "保存 ResourceManager 地址即可查看节点、队列和 YARN 应用。",
                  "Save the ResourceManager URL to monitor nodes, queues and YARN applications.",
                )}
          </p>
          <div className="connection-inputs">
            <label>
              {t("Connection name")}
              <input
                name="name"
                autoComplete="off"
                disabled={locked}
                value={draft.name}
                placeholder={t("Lab cluster")}
                aria-invalid={error?.field === "name"}
                onChange={(e) => {
                  setConfirm(false);
                  c.edit({ ...draft, name: e.target.value });
                }}
              />
            </label>
            <label>
              ResourceManager · {t("Service URL")}
              <input
                name="url"
                type="url"
                autoComplete="off"
                spellCheck={false}
                disabled={locked}
                value={draft.url}
                placeholder="https://rm.example.org"
                aria-invalid={error?.field === "url"}
                onChange={(e) => {
                  setConfirm(false);
                  c.edit({ ...draft, url: e.target.value });
                }}
              />
            </label>
          </div>
          <p className="hint">
            {t(
              "Use the ResourceManager web address without a path or credentials.",
            )}
          </p>
          <details className="access-hints">
            <summary>
              {l("不同环境怎么填？", "Which address should I use?")}
            </summary>
            <p>
              {l(
                "从运行 YarnPilot 的电脑访问 ResourceManager。填写含协议和端口的根地址，去掉 /cluster 等路径。",
                "Use the ResourceManager origin reachable from YarnPilot, including scheme and port. Remove paths such as /cluster.",
              )}
            </p>
            <p>
              <b>WSL 2 / Docker</b>　
              {l(
                "使用映射到宿主机的端口，检查本机转发。客户端在容器内时，一般使用内网主机名。",
                "Use the published host port and check local forwarding. A container client typically uses the internal host name.",
              )}
            </p>
            <p>
              <b>VMware</b>　
              {l(
                "使用可达的虚拟机地址或 NAT 转发端口，核对虚拟网卡与防火墙。",
                "Check guest networking and firewall rules. Use a reachable VM address or NAT forwarding.",
              )}
            </p>
            <p>
              <b>Linux</b>　
              {l(
                "使用可达的域名或 IP。Hadoop 客户端在另一台主机时选择 SSH，准备专用密钥和主机公钥。",
                "Use a reachable domain or IP. For a remote Hadoop client choose SSH, provision a dedicated key and pin the host key.",
              )}
            </p>
          </details>
          {error && (
            <div className="result caution" role="alert">
              <CircleAlert size={18} />
              <div>
                {failure}
                {error.requestId && <small>ID · {error.requestId}</small>}
              </div>
            </div>
          )}
          {busy && (
            <div className="result" role="status">
              <RefreshCw className="busy-icon" size={18} />
              {busy === "test"
                ? l("正在检查 ResourceManager…", "Checking ResourceManager…")
                : busy === "delete"
                  ? l("正在清除本机连接…", "Removing local connection…")
                  : l(
                      "正在保存并检查连接…",
                      "Saving and checking the connection…",
                    )}
            </div>
          )}
          {check && !busy && !error && (
            <div
              role="status"
              className={"result " + (success ? "readable" : "caution")}
            >
              {success ? <CheckCircle2 size={18} /> : <CircleAlert size={18} />}
              <div>
                <b>{t(descriptions[check.status])}</b>
                <small>
                  {source === "sample"
                    ? l("最近采样", "Last sample")
                    : source === "client"
                      ? l("客户端检查", "Client check")
                      : c.tested
                        ? t("Test only")
                        : t("Checked")}{" "}
                  · {localStamp(check.checkedAt)}
                  {check.httpStatus ? " · HTTP " + check.httpStatus : ""}
                  {check.clusterId ? " · Cluster ID " + check.clusterId : ""}
                </small>
              </div>
            </div>
          )}
          {!confirm && (
            <div className="connection-buttons">
              <button
                type={canSave ? "button" : "submit"}
                className="soft"
                disabled={locked}
                onClick={canSave ? () => c.submit("test") : undefined}
              >
                <RefreshCw size={15} />
                {busy === "test" ? t("Checking…") : t("Test connection")}
              </button>
              {canSave && (
                <button type="submit" className="primary" disabled={locked}>
                  {busy === "save" ? t("Saving…") : t("Save and check")}
                </button>
              )}
              {!dirty && !locked && children}
              {dirty && (
                <button
                  type="button"
                  className="more"
                  disabled={locked}
                  onClick={c.revert}
                >
                  {t("Revert")}
                </button>
              )}
              {profile && !dirty && (
                <button
                  type="button"
                  className="more remove"
                  ref={clear}
                  disabled={locked}
                  onClick={() => setConfirm(true)}
                >
                  <Unplug size={15} />
                  {t("Clear connection")}
                </button>
              )}
            </div>
          )}
          {confirm && profile && (
            <div
              className="confirm choice-summary flex items-center gap-3 flex-wrap"
              onKeyDown={(e) => {
                if (e.key === "Escape") cancelClear();
              }}
            >
              {t("Only remove this profile from this computer?")}
              <button
                type="button"
                className="soft"
                autoFocus
                disabled={locked}
                onClick={cancelClear}
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                className="remove"
                disabled={locked}
                onClick={() => {
                  setConfirm(false);
                  void c.submit("delete");
                }}
              >
                {t("Remove")}
              </button>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
