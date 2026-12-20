import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("./check-topology.mjs", import.meta.url));
const hosts = ["worker-a", "worker-b"];

async function probe(t, changes = {}, args = {}) {
  const leaf = { queueName: "batch", state: "RUNNING", absoluteCapacity: 50 };
  const info = {
    name: "Hadoop:service=NameNode,name=NameNodeInfo", Safemode: "", NumberOfMissingBlocks: 0,
    LiveNodes: JSON.stringify(Object.fromEntries(hosts.map((h) => [h + ":9866", { adminState: "In Service" }]))),
    ...changes.info,
  };
  const responses = {
    "/ws/v1/cluster/nodes": { nodes: { node: hosts.map((nodeHostName) => ({ nodeHostName, state: "RUNNING" })) } },
    "/ws/v1/cluster/scheduler": { scheduler: { schedulerInfo: {
      type: "capacityScheduler", queueName: "root",
      queues: { queue: [{ queueName: "team", queues: { queue: [leaf] } }] },
    } } },
    "/jmx?qry=Hadoop:service=NameNode,name=NameNodeInfo": { beans: [info] },
    "/status/cluster": { LiveNodes: hosts.map((h) => ({ name: h + ":16020" })) },
    ...changes.responses,
  };
  const calls = [];
  const server = createServer((req, res) => {
    calls.push(req.method + " " + req.url);
    const body = responses[req.url];
    if (body === null) return res.destroy();
    if (body === "redirect") res.writeHead(302, { Location: "/unexpected" });
    res.end(JSON.stringify(body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port;
  const result = await run(process.execPath, [
    cli, "--yarn", url, "--hdfs", url, "--hbase", args.hbase ?? url, "--queue", args.queue ?? "root.team.batch",
  ]).catch((e) => e);
  const code = result.code ?? 0;
  assert.deepEqual(calls.sort(), code === 2 ? [] : Object.keys(responses).map((p) => "GET " + p).sort());
  assert.doesNotMatch(result.stdout + result.stderr, /worker-a|worker-b|127\.0\.0\.1|private-value/);
  return { code, output: result.stdout };
}

test("多节点和嵌套队列只读检查通过", async (t) => {
  const { code, output } = await probe(t);
  assert.equal(code, 0);
  assert.equal(output.match(/\[通过\]/g).length, 4);
  assert.match(output, /50%/);
});

test("同主机两个端口、失联工作节点和不同队列均不能通过", async (t) => {
  const { code, output } = await probe(t, { responses: {
    "/status/cluster": { LiveNodes: [{ name: "worker-a:1" }, { name: "WORKER-A:2" }] },
    "/ws/v1/cluster/nodes": { nodes: { node: [
      { state: "RUNNING", nodeHostName: hosts[0] }, { state: "LOST", nodeHostName: hosts[1] },
    ] } },
  } }, { queue: "root.other.batch" });
  assert.equal(code, 1);
  assert.equal(output.match(/观测到 1 个/g).length, 2);
  assert.match(output, /未找到指定队列/);
});

test("安全模式和缺失块单独列出，隐藏服务原文", async (t) => {
  const { code, output } = await probe(t, { info: { Safemode: "private-value", NumberOfMissingBlocks: 3 } });
  assert.equal(code, 1);
  assert.match(output, /待核实.*缺失块 3.*安全模式/);
});

test("网关断开和 JMX 字段缺失时保留成功的 YARN 读数", async (t) => {
  const { code, output } = await probe(t, { responses: { "/status/cluster": null }, info: { LiveNodes: undefined } });
  assert.equal(code, 1);
  assert.equal(output.match(/\[通过\] YARN/g).length, 2);
  assert.match(output, /待核实.*HDFS.*格式不符/);
  assert.match(output, /待核实.*HBase/);
});

test("拒绝重定向", async (t) => {
  const { code, output } = await probe(t, { responses: { "/status/cluster": "redirect" } });
  assert.equal(code, 1);
  assert.match(output, /HTTP 302/);
});

test("地址含凭据时不发送任何请求", async (t) => {
  const { code } = await probe(t, {}, { hbase: "http://private-value@example.invalid/" });
  assert.equal(code, 2);
});
