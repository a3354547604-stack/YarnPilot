import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  use: {
    channel: process.env.BROWSER_CHANNEL || "chrome",
    viewport: { width: 1366, height: 860 },
    reducedMotion: "reduce",
  },
});
