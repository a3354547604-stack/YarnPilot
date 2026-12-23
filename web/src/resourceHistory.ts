import type { Round } from "./Experiments";

export type Metric = "memoryMB" | "vcores";
export type Allocation = {
  memoryMB: number | null;
  vcores: number | null;
  reason: string;
};
type Usage = Allocation & { running: number | null; pending: number | null };
export type AppPoint = Allocation & {
  amBlocked?: boolean;
  id: string;
  state: string;
  started: number | null;
  finished: number | null;
  containers: number | null;
};
type Point = {
  id: string;
  at: number;
  received: number;
  cluster: Usage;
  queue: Usage;
  reason: string;
  runs: { runId: string; apps: AppPoint[]; reason: string }[];
};
export type History = {
  experiment: string;
  round: number;
  source: "live" | "history";
  now: number;
  periodMs: number;
  truncated: boolean;
  reason: string;
  points: Point[];
};
export type Reading = {
  point: Point;
  ms: number;
  value: number | null;
  reason: string;
  apps: AppPoint[];
  gap: boolean;
  clock: boolean;
};

function read(point: Point, round: Round, scope: string, metric: Metric) {
  const missing = (reason: string, apps: AppPoint[] = []) => ({
    value: null,
    reason,
    apps,
  });
  if (point.reason) return missing(point.reason);
  if (scope === "cluster" || scope === "queue") {
    const usage = point[scope];
    return {
      value: usage[metric],
      reason: usage.reason,
      apps: [] as AppPoint[],
    };
  }
  const single = scope.startsWith("application_");
  const task = round.tasks.find((t) =>
    single ? t.apps.some((a) => a.id === scope) : t.template === scope,
  );
  const run = point.runs.find(
    (r) =>
      r.runId === task?.runId || (single && r.apps.some((a) => a.id === scope)),
  );
  if (!run) return missing(single ? "NO_MATCH" : "NOT_ACTIVE");
  if (run.reason) return missing(run.reason);
  const apps = run.apps.filter((a) => !single || a.id === scope);
  const active = apps.filter((a) => a.reason !== "TERMINAL");
  if (!active.length)
    return missing(apps.length ? "TERMINAL" : "NO_MATCH", apps);
  if (active.some((a) => a[metric] === null)) return missing("PARTIAL", apps);
  return {
    value: active.reduce((sum, a) => sum + (a[metric] ?? 0), 0),
    reason: "",
    apps,
  };
}

export function readings(
  history: History,
  round: Round,
  scope: string,
  metric: Metric,
): Reading[] {
  const origin = round.start;
  if (origin === null) return [];
  return history.points.map((point, i) => {
    const prev = history.points[i - 1];
    const delta = prev ? point.at - prev.at : point.at - origin;
    const clock =
      delta < 0 ||
      point.received < point.at ||
      point.at < origin ||
      point.runs.some((r) =>
        r.apps.some(
          (a) =>
            a.started !== null &&
            (a.started > point.received ||
              (a.finished !== null &&
                (a.finished < a.started || a.finished > point.received))),
        ),
      );
    const value = read(point, round, scope, metric);
    return {
      point,
      ms: point.at - origin,
      ...value,
      clock,
      gap: delta > history.periodMs * 1.75 || clock,
    };
  });
}

export function segments(rows: Reading[]) {
  const parts: Reading[][] = [];
  let next = true;
  for (const row of rows) {
    if (row.value === null) {
      next = true;
      continue;
    }
    if (next || row.gap) parts.push([]);
    parts[parts.length - 1].push(row);
    next = row.clock;
  }
  return parts;
}

export function nearest(rows: Reading[], ms: number, period: number) {
  let result: Reading | undefined;
  for (const row of rows) {
    const distance = Math.abs(row.ms - ms);
    if (
      distance <= period / 2 &&
      (!result || distance < Math.abs(result.ms - ms))
    )
      result = row;
  }
  return result;
}

export function staleSample(history: History, start: number | null) {
  if (history.source !== "live" || start === null) return false;
  const recent = history.points.slice(-3);
  if (recent.length === 3 && recent.every((p) => Boolean(p.reason)))
    return true;
  const last = history.points.findLast((p) => !p.reason)?.received ?? start;
  return history.now - last >= 3 * history.periodMs;
}

export function stats(rows: Reading[]) {
  const valid = rows.filter((r) => r.value !== null);
  const peak = valid.reduce<number | null>(
    (max, r) => (max === null ? r.value : Math.max(max, r.value!)),
    null,
  );
  return {
    valid: valid.length,
    peak,
    first: valid.at(0)?.ms,
    last: valid.at(-1)?.ms,
  };
}
