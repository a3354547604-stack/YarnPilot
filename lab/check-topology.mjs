// 只读取原生管理接口。主机计数只说明服务上报的拓扑，不证明物理机隔离。
import { parseArgs } from "node:util";

function root(value) {
  const url = new URL(value);
  if (!["http:", "https:"].includes(url.protocol) || url.origin + "/" !== url.href) {
    throw new Error("需要不含路径或凭据的服务根地址");
  }
  return url.origin;
}

function hosts(values) {
  const names = values.map((name) => {
    if (typeof name !== "string" || !name.trim()) throw new Error();
    return name.trim().toLowerCase().replace(/\.$/, "");
  });
  return new Set(names).size;
}

function hostPart(address) {
  const match = /^(\[[^\]]+\]|[^:\s]+):\d+$/.exec(address);
  if (!match) throw new Error();
  return match[1];
}

function nodeCount(count) {
  return { ok: count >= 2, detail: `观测到 ${count} 个不同主机名，目标至少 2 个` };
}

function yarn(data) {
  const nodes = data.nodes === null ? [] : data.nodes.node;
  return nodeCount(hosts(nodes.filter((n) => n.state === "RUNNING").map((n) => n.nodeHostName)));
}

function queueStatus(data, path) {
  let queue = data.scheduler.schedulerInfo;
  if (queue.type !== "capacityScheduler" || queue.queueName !== "root") {
    return { ok: false, detail: "未识别 CapacityScheduler 队列树" };
  }
  for (const name of path.split(".").slice(1)) {
    queue = queue.queues?.queue?.find((q) => q.queueName === name);
    if (!queue) return { ok: false, detail: "未找到指定队列" };
  }
  if (queue.queues?.queue?.length) return { ok: false, detail: "指定的是父队列" };
  const capacity = Number.isFinite(queue.absoluteCapacity) ? `${queue.absoluteCapacity}%` : "未上报";
  const ok = queue.state === "RUNNING";
  return { ok, detail: `${ok ? "运行中" : "非运行状态或状态缺失"}，绝对容量 ${capacity}` };
}

function hdfs(data) {
  const info = data.beans.find((b) => b.name === "Hadoop:service=NameNode,name=NameNodeInfo");
  const live = JSON.parse(info.LiveNodes);
  if (!live || typeof live !== "object" || Array.isArray(live)) throw new Error();
  const active = Object.keys(live).filter((key) => live[key].adminState === "In Service");
  const result = nodeCount(hosts(active.map(hostPart)));
  const missing = info.NumberOfMissingBlocks;
  const safe = info.Safemode === "";
  return {
    ok: result.ok && missing === 0 && safe,
    detail: `${result.detail}，缺失块 ${Number.isInteger(missing) ? missing : "未知"}，` +
      (safe ? "已退出安全模式" : "处于安全模式或状态缺失"),
  };
}

function hbase(data) {
  return nodeCount(hosts(data.LiveNodes.map((n) => hostPart(n.name))));
}

async function checkTopology(options) {
  const rm = root(options.yarn);
  const nn = root(options.hdfs);
  const rest = root(options.hbase);
  if (!/^root(?:\.[^.\s]+)+$/.test(options.queue)) throw new Error("需要完整叶队列路径");
  const probes = [
    ["YARN NodeManager", rm + "/ws/v1/cluster/nodes", yarn],
    ["YARN 队列", rm + "/ws/v1/cluster/scheduler", (data) => queueStatus(data, options.queue)],
    ["HDFS DataNode", nn + "/jmx?qry=Hadoop:service=NameNode,name=NameNodeInfo", hdfs],
    ["HBase RegionServer", rest + "/status/cluster", hbase],
  ];
  return Promise.all(probes.map(async ([service, url, read]) => {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" }, redirect: "manual", signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        await res.body?.cancel();
        return { service, ok: false, detail: `HTTP ${res.status}` };
      }
      return { service, ...read(await res.json()) };
    } catch (error) {
      const detail = error.name === "TimeoutError" ? "请求超时" :
        error.cause?.code ? "连接失败" : "响应缺失或格式不符";
      return { service, ok: false, detail };
    }
  }));
}

try {
  const arg = { type: "string" };
  const { values } = parseArgs({ options: { yarn: arg, hdfs: arg, hbase: arg, queue: arg } });
  const checks = await checkTopology(values);
  for (const { service, ok, detail } of checks) {
    console.log(`[${ok ? "通过" : "待核实"}] ${service}　${detail}`);
  }
  console.log("仅检查当前在线服务。仍需核对 HBase 存储、输入块副本和真实作业结果。");
  if (checks.some((check) => !check.ok)) process.exitCode = 1;
} catch {
  console.error("用法：node lab/check-topology.mjs --yarn <RM 根地址> --hdfs <NameNode 根地址> --hbase <REST 根地址> --queue root.default");
  process.exitCode = 2;
}
