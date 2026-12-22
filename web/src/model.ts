export const states = ["RUNNING", "ACCEPTED", "FAILED", "SUCCEEDED"] as const;
type Metric = number | null;
export type Queue = {
  name: string;
  used: Metric;
  limit: Metric;
  running: Metric;
  waiting: Metric;
};
type Summary = {
  activeNodes: Metric;
  totalNodes: Metric;
  cpu: Metric;
  memory: Metric;
  cores: Metric;
  used: Metric;
  running: Metric;
  queues: Queue[];
};
export type App = {
  run?: { id: string; name: string } | null;
  id: string;
  name: string;
  type: string | null;
  queue: string | null;
  state: string;
  elapsedMs: Metric;
  memoryMiB: Metric;
  cores: Metric;
  requestedMiB?: Metric;
  progress: Metric;
};
type Base = {
  sampledAt: string;
  applications: App[];
  nodes: {
    name: string;
    state: string;
    memoryMiB: Metric;
    totalMiB: Metric;
    cores: Metric;
    totalCores: Metric;
    report: string | null;
  }[];
};
export type Snapshot = Base & {
  source: "live";
  profile: { id: string; name: string; url: string };
  clusterId: string;
  summary: Summary;
};
export type Sample = Snapshot & {
  history: { at: string; gap?: boolean; cpu: Metric; memory: Metric }[];
};
export type Monitor = {
  status: "loading" | "online" | "offline" | "stale";
  sample: Sample | null;
  failures: number;
};
export const waiting: Monitor = {
  status: "loading",
  sample: null,
  failures: 0,
};

export function sampleFailed(current: Monitor): Monitor {
  if (!current.sample) return { ...waiting, status: "offline" };
  const failures = Math.min(3, current.failures + 1);
  return {
    ...current,
    failures,
    status: failures === 3 ? "stale" : current.status,
  };
}

export const percent = (used: Metric, total: Metric) =>
  used == null || !total ? null : Math.round((1000 * used) / total) / 10;
export function acceptSample(current: Monitor, next: Snapshot): Monitor {
  const previous = current.sample;
  const now = Date.parse(next.sampledAt);
  const same =
    previous &&
    previous.profile.id === next.profile.id &&
    previous.profile.url === next.profile.url &&
    previous.clusterId === next.clusterId &&
    Date.parse(previous.sampledAt) < now;
  const history = same
    ? previous.history.filter((p) => Date.parse(p.at) >= now - 1800000)
    : [];
  if (
    same &&
    history.length &&
    (current.failures || now - Date.parse(previous.sampledAt) > 9000)
  ) {
    history.push({
      at: new Date((now + Date.parse(previous.sampledAt)) / 2).toISOString(),
      gap: true,
      cpu: null,
      memory: null,
    });
  }
  const { cores, cpu, used, memory } = next.summary;
  history.push({
    at: next.sampledAt,
    cpu: percent(cores, cpu),
    memory: percent(used, memory),
  });
  return { status: "online", failures: 0, sample: { ...next, history } };
}
export type NodeInfo = Sample["nodes"][number];
export const time = (iso: string) =>
  new Date(Date.parse(iso) + 28800000).toISOString().slice(11, 19);
export const duration = (ms: Metric) =>
  ms == null
    ? "—"
    : [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60]
        .map((v) => String(v).padStart(2, "0"))
        .join(":");
