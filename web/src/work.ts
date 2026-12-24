import { useLayoutEffect, useRef } from "react";
import { i18n } from "./locale";
export const say = (zh: string, en: string) =>
  i18n.language === "en" ? en : zh;
export type Target = {
  mode: "ssh" | "local";
  host: string;
  port: number;
  key: string;
  user: string;
  manager: string;
  root: string;
};
export type Binding = {
  target: Target;
  url: string;
  profile: string;
  actor: string;
  cluster: string;
  fs: string;
  checked: string;
  info: Record<string, string>;
  ready: boolean;
};
export function missingHive(binding: Binding, template: string) {
  return template === "daily" && !!binding.info && binding.info.hive !== "yes";
}
// One local clock for records, experiment rounds and optimizer trials.
const clock = new Intl.DateTimeFormat("sv-SE", {
  dateStyle: "short",
  timeStyle: "medium",
  hour12: false,
});
export function localStamp(value: string | number | null) {
  if (value == null) return "—";
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? clock.format(date) : "—";
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  client?: Binding,
  key?: string,
  expected?: { profile: string; cluster?: string },
): Promise<T> {
  const response = await fetch("/api/v1/work" + path, {
    method,
    cache: "no-store",
    headers: {
      "X-YarnPilot": "1",
      "Content-Type": "application/json",
      ...(client && { "X-YarnPilot-Client": client.checked }),
      ...(expected && { "X-YarnPilot-Profile": expected.profile }),
      ...(expected?.cluster && { "X-YarnPilot-Cluster": expected.cluster }),
      ...(key && { "Idempotency-Key": key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(75000),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.code ?? "REQUEST_FAILED");
  return data;
}
export function problem(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  const hints: Record<string, [string, string]> = {
    DIRECTORY_CHANGED: [
      "目录已变化，请刷新后从第一页重新浏览。",
      "Directory changed. Refresh to start again from the first page.",
    ],
    FILE_EXISTS: [
      "同名文件已存在，请换一个名称。",
      "Name already exists. Choose another.",
    ],
    FILE_BUSY: [
      "文件仍在写入，请稍后重试。",
      "File still being written. Try again later.",
    ],
    FILE_IN_USE: [
      "该文件正在使用中，任务结束后可修改。",
      "File in use. Wait until all tasks finish.",
    ],
    FILE_CHANGED: [
      "文件已变化，请刷新后重新核对。",
      "File changed. Refresh and review it.",
    ],
    EXTERNAL_FILE: [
      "外部及旧版文件只读。",
      "External and legacy files are read-only.",
    ],
    UNVERIFIED_INPUT: [
      "该文件超出当前模板的核验范围。",
      "File exceeds template verification limits.",
    ],
    UPLOAD_CANCELLED: ["上传已取消。", "Upload cancelled."],
    OPERATION_RECOVERY_REQUIRED: [
      "上一次文件操作尚待核实，暂时无法修改。",
      "Previous operation awaiting reconciliation.",
    ],
    RUN_ACTIVE: [
      "仍有作业运行中，请等待结束后再试。",
      "Wait for running jobs and retry.",
    ],
    BAD_CANDIDATES: [
      "至少选择两档不同的并发数，并包含基线。",
      "Choose at least two limits including the baseline.",
    ],
    BAD_SEARCH: [
      "检查测试轮数、时间上限和最低提速要求。",
      "Check repeats, limits, budget and gain threshold.",
    ],
    POLICY_CHANGED: [
      "方案版本已变化，请刷新后重新预览。",
      "The policy changed. Refresh and review again.",
    ],
    NEED_VERIFIED: [
      "请选择已成功且输出核验通过的实验。",
      "Choose a successful, verified experiment.",
    ],
    NOT_RECOMMENDED: [
      "未通过复测或方案已变化，不能采用。",
      "No verified recommendation for the current policy.",
    ],
    HB_URL: [
      "请填写 HTTP(S) 网关根地址，不含账号、路径或参数。",
      "Enter the HTTP(S) gateway origin without credentials, path or query.",
    ],
    HB_OFFLINE: [
      "无法连接 HBase REST，请检查网关和地址。",
      "Check the HBase REST service and address.",
    ],
    HB_TIMEOUT: ["HBase 网关请求超时。", "HBase request timed out."],
    HB_VERSION: ["需要 HBase 2.x REST 网关。", "HBase 2.x REST is required."],
    HB_SCHEMA: [
      "表或列族不匹配，请先检查两张专用表。",
      "Check the tables and column families.",
    ],
    HB_HTTP: [
      "HBase 请求失败，请核对网关与表状态。",
      "Check the gateway and table status.",
    ],
    HB_DENIED: [
      "网关拒绝了请求，请核对读写权限。",
      "Gateway denied access. Check permissions.",
    ],
    HB_RESPONSE: [
      "HBase 响应异常，未能核验数据。",
      "Unexpected HBase response. Verification failed.",
    ],
    HB_UNVERIFIED: [
      "本次记录尚未完成同步核验。",
      "This record has not finished syncing.",
    ],
    HB_MISMATCH: [
      "回读与本地快照不一致，请核对原始行。",
      "Readback differs from the local snapshot.",
    ],
    HB_KEY_CONFLICT: ["同批出现重复行键。", "Duplicate row key in batch."],
    HB_VERSION_CONFLICT: [
      "同一行存在不同的列时间版本。",
      "Inconsistent cell timestamps.",
    ],
    HB_RANGE: [
      "请选择作业类型以及有效的起止时间。",
      "Choose a job type and valid time range.",
    ],
    HB_KEY: [
      "请输入本集群完整的应用行键。",
      "Enter a full row key for this cluster.",
    ],
    HB_ROW_MISSING: ["HBase 中没有该行。", "Row missing in HBase."],
    HB_NO_APPS: ["未找到关联的 YARN 应用。", "No linked YARN apps found."],
    HB_INCOMPLETE: [
      "有应用尚未确认终态。",
      "App completion has not been confirmed.",
    ],
    HB_DISABLED: ["请先启用 HBase 同步。", "Enable HBase sync first."],
    BAD_BUDGET: [
      "重复次数为 1 至 5 组，预算不得超过计划提交数。",
      "Choose 1–5 pairs and a budget within the planned total.",
    ],
    BAD_DEADLINE: [
      "关键作业时限为 1 至 86400 秒，也可以留空。",
      "Use a deadline of 1–86400 seconds or leave blank.",
    ],
    BAD_PLAN: [
      "请选择 2 至 4 个不同模板，核对关键作业和并发上限。",
      "Choose 2–4 distinct jobs and check the tracked job and concurrency limit.",
    ],
    BAD_QUEUE: [
      "队列名以字母、数字或下划线开头，后面还可用点和短横线，最多 64 个字符。",
      "Start with a letter, digit or underscore. Dots and hyphens are also allowed after the first character. Up to 64 characters.",
    ],
    EXPERIMENT_ACTIVE: [
      "已有实验运行中，结束后可启动下一组。",
      "Wait for the active experiment to finish.",
    ],
    KEY_REUSED: [
      "此编号已用于其他方案，请重新创建。",
      "This ID is in use. Create a new plan.",
    ],
    REPORT_NOT_READY: [
      "实验结束后才能查看分析。",
      "Analysis is available after the experiment ends.",
    ],
    PLAN_MISSING: [
      "当前连接下找不到此实验，请检查链接和连接。",
      "Check the link and active connection.",
    ],
    NOT_STARTED: ["实验尚未启动。", "This experiment has not started."],
    OUTPUT_MISMATCH: ["两轮输出不同。", "Outputs differ across rounds."],
    BAD_NAME: [
      "检查名称长度，文件名以文字、数字、下划线或短横线开头。",
      "Check name length and file name characters.",
    ],
    BAD_ROOT: [
      "工作区须为已有的专用 HDFS 目录，例如 /user/pilot/jobs。",
      "Use an existing dedicated HDFS directory.",
    ],
    BAD_USER: [
      "使用普通账户，并核对客户端实际用户。",
      "Use a non-root account and check the client user.",
    ],
    BAD_MANAGER: [
      "请输入客户端能访问的 ResourceManager 根地址。",
      "Use a ResourceManager root URL reachable from the client.",
    ],
    BAD_KEY: [
      "密钥别名只能包含英文字母、数字、下划线和短横线。",
      "Use only letters, digits, underscores or hyphens in the alias.",
    ],
    NO_HIVE: [
      "客户端未检测到 Hive，请安装后重新检查。",
      "Install Hive and recheck the client.",
    ],
    REVIEW_EXPIRED: [
      "这次核对已失效。请重新核对参数和输入，再确认提交。",
      "Review expired. Review the settings again before submitting.",
    ],
    INPUT_MISSING: [
      "此输入已不存在，请刷新数据管理。",
      "Refresh the input list and choose another file.",
    ],
    HDFS_QUOTA: [
      "HDFS 目录配额不足。请检查空间和文件数配额。",
      "Check HDFS space and namespace quotas.",
    ],
    HDFS_CAPACITY: [
      "HDFS 写入失败，请检查可用空间和数据节点。",
      "Check HDFS space and DataNode availability.",
    ],
    LOCAL_STAGING_FAILED: [
      "无法暂存上传文件，请检查服务端临时目录的空间和权限。",
      "Check local staging space and permissions.",
    ],
    TOO_LARGE: [
      "超出处理上限。文件上传最多 64 MiB，模板核验最多 2 MiB。",
      "Storage uploads allow 64 MiB. Verified jobs allow 2 MiB.",
    ],
    BAD_SIZE: [
      "请使用 1 到 40000 的行数及有效整数种子。",
      "Use 1–40,000 rows and an integer seed.",
    ],
    KEY_MISSING: [
      "缺少对应的私钥或主机公钥文件。",
      "Install the key and pinned host file.",
    ],
    HOST_IDENTITY: [
      "主机密钥不一致，请通过可信渠道核实主机。",
      "Verify the host key independently.",
    ],
    SSH_FAILED: [
      "SSH 连接失败，请检查地址、端口和密钥。",
      "Check SSH host, port and key.",
    ],
    CLIENT_BUSY: [
      "客户端正在处理其他请求，请稍后重试。",
      "Client busy. Try again shortly.",
    ],
    SOURCE_CHANGED: [
      "连接或客户端已变化。请刷新页面，核对工作目录后重试。",
      "The connection or client changed. Reload and check the workspace before retrying.",
    ],
    CLIENT_MANAGER: [
      "客户端无法读取集群信息，请检查内网地址。",
      "Check the internal ResourceManager address.",
    ],
    SETUP_REQUIRED: [
      "请先到设置保存作业客户端。",
      "Save a client in Settings first.",
    ],
    CLIENT_START_FAILED: [
      "无法启动客户端，请检查本机程序。",
      "Check local client installation.",
    ],
    CLIENT_UNAVAILABLE: [
      "与客户端的通信中断，请先核对作业状态，避免重复提交。",
      "Client communication failed. Check the job status before resubmitting.",
    ],
    NOT_READY: ["检查未通过，请先运行环境检查。", "Run client checks first."],
    INPUT_UNVERIFIED: [
      "执行副本无法核验，已停止比较。请检查集群和客户端日志。",
      "Cannot verify the execution copy. Check cluster and client logs.",
    ],
    INPUT_CHANGED: [
      "输入校验未通过。请核对 HDFS 文件、读取权限和输入文件摘要，再检查执行端。",
      "Check the HDFS file, read access, input digest and client after validation failure.",
    ],
    OUTPUT_EXISTS: [
      "输出位置已存在。先核实原任务并保留输出，再创建新运行。",
      "The output path already exists. Verify the original job and keep its output before creating a new run.",
    ],
    IN_USE: [
      "任务正在使用该文件，请稍后重试。",
      "File in use. Try again later.",
    ],
    INVALID_TEXT: [
      "请选择包含有效内容的 UTF-8 文本文件，文件不能只有空白或包含空字符。",
      "Select a UTF-8 text file with non-whitespace content and no null characters.",
    ],
    TOO_MANY_GROUPS: [
      "当前模板核验最多支持 4000 个分组。请选择其他模板或缩小输入范围。",
      "Verification supports up to 4,000 groups. Choose another template or a smaller input.",
    ],
    OUTPUT_SIZE: [
      "结果超过模板核验上限，请缩小输入范围。",
      "The result exceeds the verification limit.",
    ],
    INVALID_INPUT: [
      "文件格式或内容不适用于此模板。",
      "Review the input format.",
    ],
    CLIENT_TIMEOUT: [
      "操作超时，请先刷新核对当前结果。",
      "Refresh and verify the operation before retrying.",
    ],
  };
  return (
    (hints[code]
      ? say(...hints[code])
      : say(
          "操作未完成，请检查设置或刷新重试。",
          "Check settings or refresh and try again.",
        )) +
    " · " +
    code
  );
}

// At the narrow breakpoint these lists switch from vertical to horizontal scrolling.
export function useVisibleChoice(key: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    const active = list?.querySelector<HTMLButtonElement>(
      'button[aria-pressed="true"]',
    );
    if (!list || !active) return;
    function align(list: HTMLDivElement, active: HTMLButtonElement) {
      const box = list.getBoundingClientRect(),
        button = active.getBoundingClientRect();
      if (button.top < box.top || button.bottom > box.bottom)
        list.scrollTop +=
          button.top - box.top - (box.height - button.height) / 2;
      if (button.left < box.left || button.right > box.right)
        list.scrollLeft +=
          button.left - box.left - (box.width - button.width) / 2;
    }
    const size = new ResizeObserver(() => align(list, active));
    size.observe(list);
    size.observe(active);
    align(list, active);
    return () => size.disconnect();
  }, [key]);
  return ref;
}
