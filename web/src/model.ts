export const scenarios = [
  "online",
  "idle",
  "pressure",
  "stale",
  "offline",
  "loading",
] as const;
export type Scenario = (typeof scenarios)[number];
export const states = ["RUNNING", "ACCEPTED", "FAILED", "SUCCEEDED"] as const;
export type Status = (typeof states)[number];
export const limits = { production: 24, analytics: 10, default: 6 };
export type QueueName = keyof typeof limits;
export const queueNames = Object.keys(limits) as QueueName[];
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
export type Sample = (Snapshot | (Base & { source: "mock" })) & {
  history: { at: string; gap?: boolean; cpu: Metric; memory: Metric }[];
};
export type Monitor = {
  scenario: Scenario;
  sample: Sample | null;
  failures: number;
};
const start = Date.parse("2026-01-05T06:30:00Z");
const cpu = [
  19, 25, 31, 31, 37, 31, 44, 50, 56, 50, 44, 44, 38, 31, 38, 44, 56, 50, 44,
  50, 56, 62, 50, 44, 50, 56, 63, 56, 50, 56, 62.5,
];
const mem = [
  37, 44, 39, 53, 57, 54, 63, 78, 71, 68, 57, 58, 53, 46, 52, 67, 73, 68, 70,
  78, 82, 87, 82, 66, 61, 69, 75, 79, 73, 65, 70,
];
const rows: [string, QueueName, Status, number, number, number, number][] = [
  ["OrderAggregation", "production", "RUNNING", 138, 8, 3, 62],
  ["AccessLogAnalysis", "analytics", "RUNNING", 222, 4, 1, 74],
  ["SalesByCategory", "production", "ACCEPTED", 241, 0, 0, 0],
  ["SearchWordCount", "default", "FAILED", 12, 0, 0, 36],
  ["RevenueDaily", "production", "RUNNING", 340, 6, 2, 91],
  ["ProductViews", "analytics", "RUNNING", 404, 2, 1, 43],
  ["SessionCount", "production", "RUNNING", 433, 6, 2, 58],
  ["VisitsByHour", "analytics", "RUNNING", 561, 2, 1, 87],
  ["SalesWeekly", "production", "SUCCEEDED", 519, 0, 0, 100],
];
function generate(mode: "online" | "pressure" | "idle"): Sample {
  const busy = mode === "pressure",
    idle = mode === "idle";
  const jobs = idle ? [] : [...rows];
  if (busy)
    jobs.push(
      ["RegionRollup", "production", "ACCEPTED", 190, 0, 0, 0],
      ["SkuSummary", "production", "ACCEPTED", 82, 0, 0, 0],
    );
  const applications = jobs.map(
    ([name, queue, state, seconds, gb, cores, progress], i): App => {
      if (busy && i === 0) gb += 4;
      return {
        id: "application_1767592800000_" + String(48 - i).padStart(4, "0"),
        name,
        queue,
        state,
        type: i % 4 ? "MapReduce" : "Hive",
        elapsedMs: seconds * 1000,
        memoryMiB: gb * 1024,
        cores,
        requestedMiB: state === "ACCEPTED" ? 6 * 1024 : gb * 1024,
        progress,
      };
    },
  );
  const nodes = [8, 8, 6, 6].map((gb, i) => ({
    name: "worker-0" + (i + 1),
    state: "RUNNING",
    totalMiB: 10240,
    totalCores: 4,
    memoryMiB: idle ? 0 : 1024 * (gb + (busy ? 1 : 0)),
    cores: idle ? 0 : [3, 3, 2, 2][i],
    report: busy && i === 3 ? null : "Healthy",
  }));
  const history = cpu.map((value, i) => ({
    at: new Date(start - (30 - i) * 60000).toISOString(),
    cpu: idle ? 0 : value,
    memory: idle ? 0 : mem[i] + (busy && i >= 26 ? 10 : 0),
  }));
  return {
    source: "mock",
    sampledAt: new Date(start).toISOString(),
    nodes,
    applications,
    history,
  };
}

export function selectScenario(
  scenario: Scenario,
  previous?: Monitor,
): Monitor {
  if (scenario === "offline" || scenario === "loading")
    return { scenario, sample: null, failures: 0 };
  if (scenario === "stale") {
    let capture = previous?.sample ? previous : selectScenario("online");
    for (let i = 0; i < 3; i++) capture = sampleFailed(capture);
    return capture;
  }
  return { scenario, sample: generate(scenario), failures: 0 };
}

export function sampleFailed(current: Monitor): Monitor {
  if (!current.sample) return selectScenario("offline");
  const failures = Math.min(3, current.failures + 1);
  return {
    ...current,
    failures,
    scenario: failures === 3 ? "stale" : current.scenario,
  };
}

export function tick(current: Monitor): Monitor {
  const s = current.sample;
  if (!s || s.source === "live" || current.scenario === "stale") return current;
  const now = Date.parse(s.sampledAt) + 5000;
  const sampledAt = new Date(now).toISOString();
  const applications = s.applications.map((app) =>
    ["ACCEPTED", "RUNNING"].includes(app.state)
      ? { ...app, elapsedMs: (app.elapsedMs ?? 0) + 5000 }
      : app,
  );
  // 图表每分钟留一个样本，详情与采集时间每五秒前进。
  const history =
    now % 60000 === 0
      ? [...s.history.slice(1), { ...s.history.at(-1)!, at: sampledAt }]
      : s.history;
  return {
    ...current,
    failures: 0,
    sample: { ...s, sampledAt, applications, history },
  };
}

export function summarize(s: Sample): Summary {
  if (s.source === "live") return s.summary;
  const queues = queueNames.map((name) => {
    const jobs = s.applications.filter((job) => job.queue === name);
    const running = jobs.filter((job) => job.state === "RUNNING");
    return {
      name,
      limit: limits[name],
      used: running.reduce((n, job) => n + (job.memoryMiB ?? 0), 0) / 1024,
      running: running.length,
      waiting: jobs.filter((job) => job.state === "ACCEPTED").length,
    };
  });
  return {
    activeNodes: s.nodes.length,
    totalNodes: s.nodes.length,
    queues,
    running: queues.reduce((n, q) => n + q.running, 0),
    used: queues.reduce((n, q) => n + q.used, 0),
    cores: s.nodes.reduce((n, node) => n + (node.cores ?? 0), 0),
    memory: 40,
    cpu: 16,
  };
}
export const percent = (used: Metric, total: Metric) =>
  used == null || !total ? null : Math.round((1000 * used) / total) / 10;
export function acceptSample(current: Monitor, next: Snapshot): Monitor {
  const previous = current.sample;
  const now = Date.parse(next.sampledAt);
  const same =
    previous?.source === "live" &&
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
  return { scenario: "online", failures: 0, sample: { ...next, history } };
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
