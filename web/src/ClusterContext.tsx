import { ChevronDown, ExternalLink, Layers, Settings2 } from "lucide-react";
import type { useLive } from "./live";
import type { Config } from "./settings";
import { t } from "./locale";
import { time } from "./model";
import { type Binding, say as l } from "./work";

type Reading = ReturnType<typeof useLive>;
type Props = {
  profile: NonNullable<Config["profile"]>;
  reading: Reading;
  binding: Binding | null;
  checking: boolean;
  clientError: string;
  monitor: boolean;
  history: boolean;
  settings?: () => void;
  check?: Config["check"];
};

function monitoring(reading: Reading) {
  const { message, sample, status } = reading;
  if ("resuming" in reading && reading.resuming)
    return ["pending", l("更新中", "Updating")];
  if (message) {
    if (!sample) return ["error", l("暂无采样", "No sample")];
    return status === "stale"
      ? ["warning", l("数据已过期", "Stale data")]
      : ["warning", l("采样中断", "Sampling interrupted")];
  }
  return sample
    ? ["ok", l("监控正常", "Monitoring live")]
    : ["pending", l("正在采样", "Sampling…")];
}

// Keep the same time zone as the chart, including when the last sample was yesterday.
function exact(iso: string) {
  if (!Number.isFinite(Date.parse(iso))) return "—";
  return (
    new Date(Date.parse(iso) + 28800000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ") + " UTC+8"
  );
}

export function ClusterContext({
  profile,
  reading,
  binding,
  checking,
  clientError,
  monitor,
  history,
  settings,
  check,
}: Props) {
  const { sample, message } = reading;
  const [tone, status] = monitoring(reading);
  const clusterId = check?.clusterId ?? sample?.clusterId;
  const changed = binding && clusterId && clusterId !== binding.cluster;
  const client = checking
    ? t("Loading")
    : clientError
      ? l("读取失败", "Read failed")
      : !binding
        ? l("未配置", "Not configured")
        : changed
          ? l("集群已变更，需重新检查", "Cluster changed · recheck required")
          : (binding.target.mode === "ssh" ? "SSH" : l("本地", "Local")) +
            " · " +
            binding.actor;
  return (
    <div className="cluster">
      <details className="source-details">
        <summary title={l("查看当前集群连接","View current connection")}>
          <Layers size={15} aria-hidden="true" />
          <bdi>{profile.name}</bdi>
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="live-meta">
          <div className="context-title">
            <strong>{l("当前连接 · ", "Connection · ")}{profile.name}</strong>
            {settings && (
              <span className="signal" data-tone={tone}>
                {status}
              </span>
            )}
          </div>
          <dl>
            <dt>ResourceManager</dt>
            <dd>{profile.url}</dd>
            {clusterId && (
              <>
                <dt>{l("集群 ID", "Cluster ID")}</dt>
                <dd>
                  <code>{clusterId}</code>
                </dd>
                {sample && sample.clusterId === clusterId && (
                  <>
                    <dt>{t("Last sample")}</dt>
                    <dd>{exact(sample.sampledAt)}</dd>
                  </>
                )}
              </>
            )}
          </dl>
          <dl>
            <dt>{l("作业客户端", "Job client")}</dt>
            <dd>{client}</dd>
            {binding && !changed && (
              <>
                <dt>{l("启用时间", "Enabled at")}</dt>
                <dd>{exact(binding.checked)}</dd>
                {binding.info?.hadoop && (
                  <>
                    <dt>{l("客户端版本", "Client version")}</dt>
                    <dd>{binding.info.hadoop}</dd>
                  </>
                )}
                <dt>{l("工作目录", "Workspace")}</dt>
                <dd>
                  {binding.fs}
                  {binding.target.root}
                </dd>
              </>
            )}
          </dl>
          <div className="context-links">
            {settings && (
              <button type="button" onClick={settings}>
                <Settings2 size={15} />
                {l("管理连接", "Manage connection")}
              </button>
            )}
            <a
              href={profile.url + "/cluster/cluster"}
              target="_blank"
              rel="noreferrer"
            >
              {t("Open YARN")}
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </details>
      {monitor ? (
        <div className="monitor-readout" key={tone}>
          <span className="signal" data-tone={tone}>
            {status}
          </span>
          {sample && (
            <time
              className="timestamp"
              dateTime={sample.sampledAt}
              title={exact(sample.sampledAt)}
              aria-label={t("Last sample") + " " + exact(sample.sampledAt)}
            >
              <span>
                {message || tone === "pending"
                  ? l("上次采样", "Last sample")
                  : l("更新于", "Updated")}
              </span>{" "}
              {time(sample.sampledAt)}
            </time>
          )}
        </div>
      ) : history ? (
        <span className="source-note">{l("本机记录", "Local history")}</span>
      ) : null}
    </div>
  );
}
