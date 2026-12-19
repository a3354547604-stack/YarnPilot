import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { fileURLToPath } from "node:url";

export default defineConfig({
  define: {
    "import.meta.env.HAS_DEV_API": JSON.stringify(
      Boolean(process.env.YARNPILOT_API),
    ),
  },
  plugins: [react(), tailwind(), viteSingleFile()],
  server: {
    proxy: process.env.YARNPILOT_API
      ? { "/api": { target: process.env.YARNPILOT_API } }
      : undefined,
    fs: {
      allow: [".", fileURLToPath(new URL("../docs/design", import.meta.url))],
    },
  },
});
