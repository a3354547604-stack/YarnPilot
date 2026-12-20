import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const api = process.env.YARNPILOT_API;
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
);

export default defineConfig({
  define: {
    "import.meta.env.HAS_DEV_API": JSON.stringify(Boolean(api)),
  },
  plugins: [
    react(),
    tailwind(),
    viteSingleFile(),
    {
      name: "yarnpilot-offline-preview",
      transformIndexHtml() {
        return [
          { tag: "meta", attrs: { name: "yarnpilot-version", content: version } },
        ];
      },
      configurePreviewServer({ config, middlewares }) {
        if (api) return;
        // Mark only Vite's preview response. The same dist file is packed into the live JAR.
        const file = resolve(config.root, config.build.outDir, "index.html");
        const html = readFileSync(file, "utf8").replace(
          "<html ",
          "<html data-offline ",
        );
        middlewares.use((req, res, next) => {
          const path = req.url?.split("?")[0];
          if (req.method !== "GET" || (path !== "/" && path !== "/index.html"))
            return next();
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Cache-Control", "no-store");
          res.end(html);
        });
      },
    },
  ],
  server: {
    proxy: api ? { "/api": { target: api } } : undefined,
    fs: {
      allow: [".", fileURLToPath(new URL("../docs/design", import.meta.url))],
    },
  },
});
