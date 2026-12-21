// Read only the current run snapshot. Never copy arbitrary client text into a finding.
export type Observation = {
  state: string;
  issue: string;
  log: string;
  apps: { state: string; result: string }[];
};

const issues = {
  INPUT_MISSING: "input",
  INPUT_CHANGED: "changed",
  OUTPUT_EXISTS: "exists",
  OUTPUT_MISMATCH: "output",
  COUNTER_MISMATCH: "counter",
  UNKNOWN_QUEUE: "queue",
  NO_HIVE: "hive",
  COMPILE_FAILED: "compile",
  CLIENT_RESOURCES: "compile",
  CLIENT_BUSY: "busy",
  CHECK_CONNECTION: "connection",
  CLIENT_MANAGER: "connection",
  SOURCE_CHANGED: "connection",
  BAD_USER: "identity",
  KEY_MISSING: "identity",
  HOST_IDENTITY: "identity",
  SSH_FAILED: "connection",
  CLIENT_START_FAILED: "connection",
  CLIENT_UNAVAILABLE: "connection",
  CLIENT_TIMEOUT: "receipt",
  NO_RECEIPT: "receipt",
  MISSING_APP: "missingApp",
} as const;

type Cause = (typeof issues)[keyof typeof issues] | "permission" | "memory" |
  "waiting" | "application" | "submission" | "unknown";
type Evidence = {
  source: "issue" | "state" | "log" | "app";
  marker: string;
  line?: number;
  app?: number;
};
type Finding = { cause: Cause; evidence: Evidence[] };

function known(code: string) {
  return Object.hasOwn(issues, code) ? issues[code as keyof typeof issues] : undefined;
}

// Strong, specific signals only. A FileNotFoundException alone may refer to a JAR.
const patterns: [RegExp, Cause, string][] = [
  [/\bInput path does not exist\b/i, "input", "Input path does not exist"],
  [/\bFileAlreadyExistsException\b.*\bOutput directory\b/i, "exists", "FileAlreadyExistsException"],
  [/\bAccessControlException\b/i, "permission", "AccessControlException"],
  [/\bPermission denied\b/i, "permission", "Permission denied"],
  [/\bunknown queue\b/i, "queue", "Unknown queue"],
  [/\bOutOfMemoryError\b/i, "memory", "OutOfMemoryError"],
  [/Container killed by YARN for exceeding memory limits/i, "memory", "Container killed by YARN for exceeding memory limits"],
  [/\bhive: command not found\b/i, "hive", "hive: command not found"],
];

export function diagnose(run: Observation): Finding | null {
  if (run.state === "WAITING") {
    const index = run.apps.findIndex((app) => app.state === "ACCEPTED");
    return index < 0 ? null : {
      cause: "waiting", evidence: [{ source: "app", marker: "ACCEPTED", app: index + 1 }],
    };
  }
  if (run.state !== "FAILED" && run.state !== "UNKNOWN") return null;

  const cause = known(run.issue);
  const evidence: Evidence[] = cause || run.issue === "CLIENT_FAILED"
    ? [{ source: "issue", marker: run.issue }]
    : [{ source: "state", marker: run.state }];
  // A lost receipt or partial application list must not turn into advice to retry.
  if (run.state === "UNKNOWN")
    return { cause: cause === "missingApp" ? cause : "receipt", evidence };
  if (cause) return { cause, evidence };

  const lines = (run.log || "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const code = /^YP_ERROR ([A-Z_]+)$/.exec(lines[i])?.[1];
    const signal = code && known(code);
    if (code && signal) {
      evidence.push({ source: "log", marker: code, line: i + 1 });
      return { cause: signal, evidence };
    }
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    for (const [pattern, hint, marker] of patterns) {
      if (pattern.test(lines[i])) {
        evidence.push({ source: "log", marker, line: i + 1 });
        return { cause: hint, evidence };
      }
    }
  }
  const failed = run.apps.findIndex((a) => a.state === "FAILED" || a.result === "FAILED");
  if (failed >= 0) {
    evidence.push({ source: "app", marker: "FAILED", app: failed + 1 });
    return { cause: "application", evidence };
  }
  return { cause: !run.apps.length && run.issue === "CLIENT_FAILED" ? "submission" : "unknown", evidence };
}

// [title, next step] in the two UI languages
export const advice: Record<Cause, [string, string, string, string]> = {
  input: ["找不到输入文件", "Input not found",
    "在数据管理中核对输入版本和 HDFS 路径。缺失时重新上传并选择新版本。",
    "Check the input version and HDFS path. Upload and select a new version if the file is missing."],
  changed: ["输入校验未通过", "Input verification failed",
    "对照运行快照的 SHA-256 与原文件。另存为新版本，保留原始记录。",
    "Compare the snapshot SHA-256 with the original file. Keep the old record and publish a new version."],
  exists: ["输出目录已存在", "Output path already exists",
    "核对运行快照中的目录和原应用状态。保留已有输出，确认没有在途作业后再新建运行。",
    "Check the snapshot path and original app status. Keep existing output and rule out an active run first."],
  permission: ["访问被拒绝", "Access denied",
    "核对执行身份、输入读取权限、工作目录写权限和队列提交权限。请管理员按需授权。",
    "Check the client identity, input read access, workspace write access and queue permissions."],
  queue: ["队列不存在或不可用", "Queue unavailable",
    "在队列页核对可提交的叶队列。沿用参数新建作业后，先改正队列名再核对。",
    "Find a writable leaf queue. Correct the queue name and review the parameters before submitting again."],
  waiting: ["应用正在等待调度", "Waiting for scheduling",
    "对照队列可用资源、应用上限和其他任务。仅凭等待状态无法判断资源不足，请勿重复提交。",
    "Check queue resources, application limits and other jobs. Waiting alone does not prove a shortage. Do not resubmit."],
  memory: ["发现内存不足线索", "Possible memory pressure",
    "对照失败容器的诊断和内存上限，区分 JVM 堆与容器限制，再用小样本复测。",
    "Compare container diagnostics with JVM heap and container limits. Recheck on a small input."],
  hive: ["执行端缺少 Hive 命令", "Hive command unavailable",
    "检查执行账户能否运行 Hive CLI，再到设置重新检查客户端。",
    "Check Hive CLI availability for the execution user, then recheck the client in Settings."],
  output: ["结果核验未通过", "Result verification failed",
    "逐个检查关联应用的终态，再将输出与同一输入版本的预期结果逐行对照。",
    "Check each linked app's final status, then compare output rows against the expected result for this input."],
  counter: ["异常行计数未通过核验", "Rejected row count unverified",
    "核对输入格式、预期异常行数及日志中的 YP_REJECTED。缺少计数时不能按零处理。",
    "Compare the input format, expected invalid rows and YP_REJECTED in the log. A missing count is not zero."],
  connection: ["无法核实执行环境", "Client or cluster unavailable",
    "在设置中核对活动集群、ResourceManager 和执行端连通性，重新运行环境检查。",
    "Verify the active cluster, ResourceManager and client connectivity in Settings."],
  identity: ["执行身份核验失败", "Identity check failed",
    "核对执行账户、密钥别名和已登记的主机身份。主机密钥变化时先向管理员核实。",
    "Verify the client user, key alias and pinned host identity. Confirm host key changes with the administrator."],
  compile: ["客户端工具准备失败", "Client tools unavailable",
    "核对执行端 JDK、javac、jar 及工作目录写权限，再检查客户端。",
    "Verify the client JDK, javac, jar and workspace write access, then recheck the client."],
  busy: ["客户端正忙", "Client busy",
    "查看其他运行的状态和客户端日志，等现有任务结束后再核对。",
    "Review other runs and client logs. Recheck after current work finishes."],
  receipt: ["尚未确认运行状态", "Run status unconfirmed",
    "平台正在自动核实。检查客户端连接与 YARN 应用记录，确认结果前不要重复提交。",
    "Verification is in progress. Check the client connection and YARN records. Do not resubmit."],
  missingApp: ["关联应用记录不完整", "Incomplete application history",
    "按运行编号和用户核对原生 YARN 历史，检查是否缺少 Hive 阶段。确认终态前不要重复提交。",
    "Check YARN history by run ID and user for missing stages. Do not resubmit until the final state is known."],
  application: ["关联应用执行失败", "Linked application failed",
    "打开对应的 YARN 应用，查看失败任务的诊断与容器日志，核对首个报错阶段。",
    "Open the linked YARN app and inspect the first failing task and its container logs."],
  submission: ["客户端失败，未确认关联应用", "Client failed without a confirmed app",
    "先核对原生 YARN 提交记录和客户端日志。当前证据不足以判断提交是否到达集群。",
    "Check YARN submission history and the client log. Delivery to the cluster is unconfirmed."],
  unknown: ["暂无明确原因", "Cause undetermined",
    "现有记录不足以定位原因。保留运行快照，核对客户端完整日志及原生 YARN 诊断。",
    "Keep the snapshot and compare the complete client log with the original YARN diagnostics."],
};
