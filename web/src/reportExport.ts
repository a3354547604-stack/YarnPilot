import type { Experiment } from "./Experiments";
import type { Report } from "./ExperimentAnalysis";
import type { Template } from "./templates";

export type RecordSource = { item: Experiment; data: Report };
const codes = new Set(
  (
    "ENV_LEGACY ENV_UNKNOWN ENV_GAP ENV_TIMEOUT ENV_MISMATCH ENV_ACTIVITY LOAD_CHANGED OBSERVATION COMPARABLE INVALID INPUT_UNVERIFIED INPUT_MISSING " +
    "MATCHED VARIED UNKNOWN PENDING LEGACY LOAD NO_SAMPLES TRUNCATED GAPS CLUSTER QUEUE " +
    "WAITING RUNNING FINISHED KILLED SUCCEEDED FAILED CANCELLED CANCELING STOPPING QUEUED SUBMITTING BUDGET_EXHAUSTED " +
    "NOT_SUBMITTED RUN_MISMATCH INPUT_CHANGED MISSING_APP APP_MISMATCH OUTPUT_MISMATCH INVALID_TIME NOT_STARTED INCOMPLETE NOT_COMPARABLE " +
    "QUEUE_MISSING QUEUE_AMBIGUOUS SOURCE_CHANGED PARTIAL TIMEOUT UNREACHABLE DENIED CLOCK CLOCK_CHANGE INVALID_RESPONSE EMPTY HTTP_ERROR " +
    "COUNTER_MISMATCH UNKNOWN_QUEUE CLIENT_FAILED CLIENT_BUSY COMPILE_FAILED KEY_MISSING BAD_USER HOST_IDENTITY"
  ).split(" "),
);
const code = (s: string) => (s === "" ? "" : codes.has(s) ? s : "UNKNOWN");
const number = (n: unknown) =>
  typeof n === "number" && Number.isFinite(n) ? n : null;
const timestamp = (n: unknown) =>
  typeof n === "number" &&
  Number.isSafeInteger(n) &&
  n > 0 &&
  n < 8640000000000000
    ? n
    : null;
const date = (s: string | null) =>
  s && timestamp(Date.parse(s)) ? new Date(s).toISOString() : null;
const templates: Template[] = [
  "wordcount",
  "keywords",
  "sales",
  "daily",
  "access",
];
function template(key: Template) {
  if (!templates.includes(key)) throw Error("INVALID_TEMPLATE");
  return key;
}
export const shortId = (s: string) =>
  /^[a-f0-9]{32}$/.test(s) ? "EXP-" + s.slice(0, 10).toUpperCase() : "EXP";
export const roundLabel = (index: number) =>
  String(1 + Math.floor(index / 2)) + (index % 2 ? "B" : "A");
type Resources = Report["rounds"][number]["resources"];
function peak(data: Resources["cluster"]) {
  return {
    memoryMB: number(data.memoryMB),
    vcores: number(data.vcores),
    memoryPoints: number(data.memoryPoints),
    corePoints: number(data.corePoints),
    reasons: data.reasons.map(code),
  };
}

// Only explicitly mapped fields can leave the live workspace. Never serialise the API objects.
function project({ item, data }: RecordSource, cluster: string, queue: string) {
  if (
    data.experiment !== item.id ||
    !item.ended ||
    data.source !== "history" ||
    data.formula !== "v1" ||
    data.rounds.length !== item.spec.repeats * 2 ||
    data.perJob.length !== item.spec.tasks.length ||
    item.rounds.length !== data.rounds.length
  )
    throw Error("INVALID_REPORT");
  const { spec } = item,
    { validation: v } = data;
  if (
    v.planned !== spec.tasks.length * data.rounds.length ||
    data.evidenceRefs.length !== v.planned
  )
    throw Error("MISSING_EVIDENCE");
  const valid =
    item.loadComparison === "MATCHED" && item.comparable !== false &&
    v.comparable === true && v.verified === v.planned && v.reasons.length === 0;
  const pair = (p: Report["summary"]["total"]) => ({
    serialMs: valid ? number(p.serial.value) : null,
    parallelMs: valid ? number(p.parallel.value) : null,
    savedMs: valid ? number(p.savedMs) : null,
  });
  const rounds = data.rounds.map((r, i) => {
    if (i !== r.index) throw Error("ROUND_ORDER");
    const check = item.environment?.rounds[i];
    const load = item.rounds[i].load,
      res = r.resources;
    return {
      round: roundLabel(i),
      limit: i % 2 ? number(spec.limit) : 1,
      peakLaunchedJobs: number(item.rounds[i].peakLaunchedJobs ?? null),
      amBlocked: data.checks?.amBlockedRounds?.includes(i) ? true : null,
      launchOverlap: typeof item.rounds[i].launchOverlap === "boolean" ? item.rounds[i].launchOverlap : null,
      startMs: timestamp(item.rounds[i].start),
      endMs: timestamp(item.rounds[i].end),
      totalMs: number(r.total.value),
      totalReason: code(r.total.reason),
      criticalMs: number(r.critical.value),
      criticalReason: code(r.critical.reason),
      onTime: typeof r.onTime === "boolean" ? r.onTime : null,
      load: {
        at: date(load?.at ?? null),
        running: number(load?.running),
        pending: number(load?.pending),
        memoryMB: number(load?.allocatedMB),
        vcores: number(load?.vcores),
        nodes: number(load?.activeNodes),
        reason: code(load?.reason ?? "NOT_STARTED"),
      },
      environment: check ? {
        policy: "DEDICATED",
        waitMs: check.admitted ? number(Date.parse(check.admitted) - Date.parse(check.since)) : null,
        untilIdleMs: number(check.releaseMs), stable: number(check.streak),
        required: number(check.policy.samples), runtimeChecks: number(check.checks),
        issue: code(check.interference || check.reason),
      } : null,
      periodMs: number(res.periodMs),
      points: number(res.points),
      gaps: number(res.gaps),
      truncated: res.truncated === true,
      cluster: peak(res.cluster),
      queue: peak(res.queue),
    };
  });
  const refs = new Map(data.evidenceRefs.map((e) => [e.ref, e]));
  const jobs = data.perJob.map((j, k) => {
    if (
      j.template !== spec.tasks[k].template ||
      j.critical !== (j.template === spec.critical) ||
      j.observations.length !== rounds.length
    )
      throw Error("JOB_ORDER");
    return {
      template: template(j.template),
      critical: j.critical === true,
      inputVersion: number(j.version),
      rows: number(j.rows),
      sha256:
        typeof j.sha === "string" && /^[a-f0-9]{64}$/.test(j.sha)
          ? j.sha
          : null,
      wait: pair(j.waitBeforeSubmit),
      duration: pair(j.duration),
      delivery: pair(j.delivery),
      observations: j.observations.map((o, i) => {
        const ref = "R" + (i + 1) + "-J" + (k + 1),
          e = refs.get(ref),
          task = item.rounds[i].tasks[k];
        if (
          o.ref !== ref ||
          !e ||
          i !== e.round ||
          task.template !== j.template ||
          task.sha !== j.sha ||
          task.version !== j.version ||
          task.apps.length !== e.applications.length ||
          task.apps.some((app, index) => app.id !== e.applications[index]) ||
          e.runId !== task.runId ||
          e.submittedMs !== task.submitted ||
          e.endedMs !== task.ended
        )
          throw Error("STALE_RECORD");
        const apps = task.apps.map((app, a) => {
          return {
            alias: ref + "-A" + (a + 1),
            state: code(app.state),
            result: code(app.result),
            startedMs: timestamp(app.started),
            finishedMs: timestamp(app.finished),
          };
        });
        return {
          ref,
          round: roundLabel(i),
          state: code(o.state),
          issue: code(o.issue),
          apps,
          submittedMs: timestamp(e.submittedMs),
          endedMs: timestamp(e.endedMs),
          waitMs: number(o.times.waitBeforeSubmit.value),
          durationMs: number(o.times.duration.value),
          deliveryMs: number(o.times.delivery.value),
          timeReason: code(o.times.duration.reason),
          outputRows: e.runId ? number(o.outputRows) : null,
        };
      }),
    };
  });
  return {
    experiment: shortId(item.id),
    started: date(item.started),
    ended: date(item.ended),
    state: code(item.state),
    conditions: {
      cluster,
      queue,
      critical: template(spec.critical),
      limit: number(spec.limit),
      repeats: number(spec.repeats),
      budget: number(spec.budget),
      deadlineSeconds: number(spec.deadlineSeconds),
      loadComparison: code(item.loadComparison),
    },
    validation: {
      comparable: valid,
      inputsMatched: number(data.checks?.inputs ?? null),
      outputsMatched: number(data.checks?.outputs ?? null),
      grade: code(valid ? "COMPARABLE" : v.grade === "INVALID" ? "INVALID" : v.complete ? "OBSERVATION" : "INCOMPLETE"),
      verified: number(v.verified),
      planned: number(v.planned),
      reasons: v.reasons.map(code),
    },
    summary: {
      total: pair(data.summary.total),
      critical: pair(data.summary.critical),
      speedup: valid ? number(data.summary.speedup) : null,
      reduction: valid ? number(data.summary.reduction) : null,
    },
    missingMetrics: data.missingMetrics.map(code),
    rounds,
    jobs,
  };
}
export type SafeReport = ReturnType<typeof project>;
export type Condition =
  | "cluster"
  | "execution"
  | "queue"
  | "order"
  | "input"
  | "critical"
  | "limit"
  | "budget"
  | "repeats"
  | "deadlineSeconds";
function compare(
  current: SafeReport,
  base: SafeReport,
  source: RecordSource,
  other: RecordSource,
) {
  const changes: Condition[] = [];
  if (
    JSON.stringify(source.item.environment?.rounds[0]?.current.base) !==
      JSON.stringify(other.item.environment?.rounds[0]?.current.base) ||
    source.item.mode !== other.item.mode ||
    source.item.actor !== other.item.actor ||
    source.item.root !== other.item.root
  )
    changes.push("execution");
  for (const key of [
    "cluster",
    "queue",
    "critical",
    "limit",
    "repeats",
    "budget",
    "deadlineSeconds",
  ] as const)
    if (current.conditions[key] !== base.conditions[key]) changes.push(key);
  if (
    current.jobs.length !== base.jobs.length ||
    current.jobs.some((job, j) => job.template !== base.jobs[j]?.template)
  )
    changes.push("order");
  if (
    current.jobs.length !== base.jobs.length ||
    current.jobs.some((job, j) => {
      const k = base.jobs.findIndex((x) => x.template === job.template);
      return (
        k < 0 ||
        !job.sha256 ||
        job.sha256 !== base.jobs[k].sha256 ||
        ((job.inputVersion !== 0 || base.jobs[k].inputVersion !== 0) &&
          (job.inputVersion !== base.jobs[k].inputVersion ||
            source.item.spec.tasks[j].input !== other.item.spec.tasks[k].input))
      );
    })
  )
    changes.push("input");
  const comparable =
    current.validation.comparable &&
    base.validation.comparable &&
    changes.every((key) => key === "limit" || key === "deadlineSeconds");
  const diff = (a: number | null, b: number | null) =>
    comparable && a != null && b != null ? b - a : null;
  return {
    changes,
    comparable,
    serialSavedMs: diff(
      current.summary.total.serialMs,
      base.summary.total.serialMs,
    ),
    parallelSavedMs: diff(
      current.summary.total.parallelMs,
      base.summary.total.parallelMs,
    ),
    criticalSavedMs: diff(
      current.summary.critical.parallelMs,
      base.summary.critical.parallelMs,
    ),
  };
}
export function prepare(source: RecordSource, other?: RecordSource) {
  const current = project(source, "C1", "Q1");
  const base = other
    ? project(
        other,
        source.item.cluster === other.item.cluster ? "C1" : "C2",
        source.item.cluster === other.item.cluster &&
          source.item.spec.queue === other.item.spec.queue
          ? "Q1"
          : "Q2",
      )
    : null;
  return {
    schema: "YarnPilot.offline.v1",
    source: "history",
    formula: "v1",
    units: {
      elapsed: "ms",
      timestamps: "Unix ms / ISO UTC",
      deadline: "s",
      memory: "MB",
      cores: "vCores",
      reduction: "fraction",
    },
    timing: "PLATFORM",
    estimated: false,
    applicationTimes: "YARN",
    resources: "ResourceManager",
    savedMs: "serial - parallel",
    comparisonSavedMs: "reference - current",
    current,
    reference: base,
    comparison: base && other ? compare(current, base, source, other) : null,
  };
}
export type Bundle = ReturnType<typeof prepare>;

// One row per planned logical job per round, including jobs never submitted.
export function csv(bundle: Bundle) {
  const rows = [bundle.current, bundle.reference].flatMap((r, n) => {
    if (!r) return [];
    const c = r.conditions;
    return r.rounds.flatMap((round, i) =>
      r.jobs.map((job) => {
        const obs = job.observations[i];
        const apps = (field: keyof (typeof obs.apps)[number]) =>
          obs.apps.map((a) => a[field] ?? "").join("|");
        return {
          experiment: r.experiment,
          role: n ? "reference" : "current",
          source: "history",
          experiment_state: r.state,
          comparable: r.validation.comparable,
          inputs_matched: r.validation.inputsMatched,
          outputs_matched: r.validation.outputsMatched,
          peak_launched_jobs: round.peakLaunchedJobs,
          am_limit_observed: round.amBlocked ? "yes" : "",
          grade: r.validation.grade,
          launch_overlap: round.launchOverlap ?? "",
          policy: round.environment?.policy ?? "",
          environment_wait_ms: round.environment?.waitMs ?? null,
          until_idle_ms: round.environment?.untilIdleMs ?? null,
          stable_samples: round.environment?.stable ?? null,
          required_samples: round.environment?.required ?? null,
          environment_issue: round.environment?.issue ?? "",
          issues: r.validation.reasons.join("|"),
          cluster: c.cluster,
          queue: c.queue,
          round: round.round,
          strategy: i % 2 ? "parallel" : "serial",
          limit: round.limit,
          budget: c.budget,
          deadline_s: c.deadlineSeconds,
          ref: obs.ref,
          job: job.template,
          critical: job.critical,
          version: job.inputVersion,
          sha256: job.sha256,
          input_rows: job.rows,
          state: obs.state,
          issue: obs.issue,
          output_rows: obs.outputRows,
          round_start_ms: round.startMs,
          submitted_ms: obs.submittedMs,
          ended_ms: obs.endedMs,
          wait_ms: obs.waitMs,
          duration_ms: obs.durationMs,
          delivery_ms: obs.deliveryMs,
          time_reason: obs.timeReason,
          app_aliases: apps("alias"),
          app_states: apps("state"),
          app_results: apps("result"),
          yarn_started_ms: apps("startedMs"),
          yarn_finished_ms: apps("finishedMs"),
          batch_ms: round.totalMs,
          batch_reason: round.totalReason,
          critical_ms: round.criticalMs,
          critical_reason: round.criticalReason,
          on_time: round.onTime,
          period_ms: round.periodMs,
          samples: round.points,
          gaps: round.gaps,
          truncated: round.truncated,
          cluster_mb: round.cluster.memoryMB,
          cluster_vcores: round.cluster.vcores,
          cluster_mb_points: round.cluster.memoryPoints,
          cluster_vcore_points: round.cluster.corePoints,
          cluster_issues: round.cluster.reasons.join("|"),
          queue_mb: round.queue.memoryMB,
          queue_vcores: round.queue.vcores,
          queue_mb_points: round.queue.memoryPoints,
          queue_vcore_points: round.queue.corePoints,
          queue_issues: round.queue.reasons.join("|"),
          load_running: round.load.running,
          load_pending: round.load.pending,
          load_mb: round.load.memoryMB,
          load_vcores: round.load.vcores,
          load_nodes: round.load.nodes,
          load_reason: round.load.reason,
        };
      }),
    );
  });
  const quote = (v: unknown) => {
    let s = String(v ?? "");
    if (typeof v === "string" && /^[\s\u0000-\u001f]*[=+@-]/.test(s))
      s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  };
  return (
    "\uFEFF" +
    [Object.keys(rows[0]), ...rows.map((row) => Object.values(row))]
      .map((line) => line.map(quote).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
