import type { Page } from "@playwright/test";
import type { Snapshot } from "../src/model";

export const entry = "http://monitor.invalid/";
const profile = { name: "测试集群", id: "test", url: "http://rm.invalid" };

// Only the test runner intercepts these HTTP requests. The production build
// reads the same endpoints from the service and cannot opt into a fixture.
export function reading(idle = false): Snapshot {
  const active = idle ? 0 : 6;
  const states = [
    "RUNNING",
    "RUNNING",
    "ACCEPTED",
    "FAILED",
    "RUNNING",
    "RUNNING",
    "RUNNING",
    "RUNNING",
    "SUCCEEDED",
    "ACCEPTED",
    "ACCEPTED",
  ];
  const applications = idle
    ? []
    : states.map((state, i) => ({
        id: "application_12345678_" + (1000 + i),
        name:
          i === 2 ? "SalesByCategory" : i === 10 ? "SkuSummary" : "Job-" + i,
        queue:
          i === 3 ? "default" : i === 1 || i === 5 ? "analytics" : "production",
        type: "MapReduce",
        state,
        elapsedMs: 35000,
        memoryMiB: state === "RUNNING" ? 4096 : 0,
        cores: state === "RUNNING" ? 1 : 0,
        requestedMiB: 6144,
        progress: 0,
      }));
  return {
    source: "live",
    profile,
    clusterId: "12345678",
    sampledAt: new Date().toISOString(),
    summary: {
      activeNodes: 4,
      totalNodes: 4,
      cpu: 16,
      memory: 40,
      running: active,
      cores: idle ? 0 : 10,
      used: idle ? 0 : 28,
      queues: [
        {
          name: "production",
          used: idle ? 0 : 24,
          limit: 24,
          running: idle ? 0 : 4,
          waiting: idle ? 0 : 3,
        },
        {
          name: "analytics",
          used: idle ? 0 : 4,
          limit: 10,
          running: idle ? 0 : 2,
          waiting: 0,
        },
        { name: "default", used: 0, limit: 6, running: 0, waiting: 0 },
      ],
    },
    applications,
    nodes: [8, 8, 6, 6].map((gb, i) => ({
      name: "worker-0" + (i + 1),
      state: "RUNNING",
      totalMiB: 10240,
      totalCores: 4,
      memoryMiB: idle ? 0 : gb * 1024,
      cores: idle ? 0 : i < 2 ? 3 : 2,
      report: i === 3 ? null : "Healthy",
    })),
  };
}

export async function serveMonitor(page: Page, path: string, origin = entry) {
  await page.route(origin + "**", async (route) => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fulfill({ path });
    const url = new URL(req.url()).pathname;
    if (url === "/api/v1/settings")
      return route.fulfill({
        json: {
          preferences: { language: "zh", theme: "light" },
          connection: profile,
          check: null,
        },
      });
    if (url === "/api/v1/settings/preferences")
      return route.fulfill({ json: req.postDataJSON() });
    if (url === "/api/v1/clusters/test/overview")
      return route.fulfill({ json: reading() });
    if (url === "/api/v1/work/client")
      return route.fulfill({
        json: {
          profile: profile.id,
          target: {
            mode: "local",
            root: "/work",
            manager: profile.url,
            host: "",
            user: "",
            key: "",
            port: 22,
          },
          fs: "hdfs://test",
          actor: "worker",
          checked: "2026-01-01T00:00:00Z",
          ready: true,
          info: { java: "21", hadoop: "3" },
          url: profile.url,
          cluster: "12345678",
        },
      });
    if (
      req.method() === "GET" &&
      [
        "/api/v1/work/data",
        "/api/v1/work/files",
        "/api/v1/work/runs",
        "/api/v1/work/experiments",
      ].includes(url)
    )
      return route.fulfill({ json: [] });
    return route.fulfill({ status: 404, json: { code: "NOT_FOUND" } });
  });
}
