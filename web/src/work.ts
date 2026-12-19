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
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const response = await fetch("/api/v1/work" + path, {
    method,
    cache: "no-store",
    headers: { "X-YarnPilot": "1", "Content-Type": "application/json" },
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
    SOURCE_CHANGED: [
      "目标集群已变化，请重新检查并保存客户端。",
      "Recheck and save the client for this cluster.",
    ],
    CLIENT_MANAGER: [
      "客户端无法读取集群信息，请检查内网地址。",
      "Check the internal ResourceManager address.",
    ],
    SETUP_REQUIRED: [
      "请先到设置保存作业客户端。",
      "Save a client in Settings first.",
    ],
    CLIENT_UNAVAILABLE: [
      "无法启动客户端，请检查本机程序。",
      "Check local client installation.",
    ],
    NOT_READY: ["检查未通过，请先运行环境检查。", "Run client checks first."],
    INPUT_CHANGED: [
      "输入校验失败，请重新上传。",
      "Upload a clean input version.",
    ],
    IN_USE: [
      "已关联运行的输入受保护。",
      "Inputs referenced by runs are protected.",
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
