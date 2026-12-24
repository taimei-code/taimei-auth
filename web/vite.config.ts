import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { WEB_BASE_PATH } from "./web-base-path";

const webDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: WEB_BASE_PATH,
  root: webDir,
  resolve: {
    alias: {
      "@core": path.resolve(webDir, "../src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
  },
});
