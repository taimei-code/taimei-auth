import { cpSync, rmSync } from "node:fs";
import path from "node:path";
import { redirectHostsPlugin } from "./redirect-hosts-plugin";

const root = path.join(import.meta.dir, "..");
const output = path.join(root, "packages/auth-client-non-production/server");

rmSync(output, { recursive: true, force: true });
const built = await Bun.build({
  entrypoints: [
    "testing/start-on-host.ts",
    "testing/check-host.ts",
    "testing/server.ts",
    "testing/dev-environment-relay.ts",
    "db/migrate.ts",
    "db/migrate-manual.ts",
  ].map((file) => path.join(root, file)),
  root,
  outdir: output,
  target: "bun",
  minify: true,
  plugins: [redirectHostsPlugin],
});
if (!built.success) throw new AggregateError(built.logs, "試験用の server をまとめられない");
cpSync(path.join(root, "drizzle"), path.join(output, "drizzle"), { recursive: true });

const web = Bun.spawnSync(
  [
    "bun",
    "run",
    "build:web:non-production",
    "--outDir",
    path.join(output, "web/dist"),
    "--emptyOutDir",
  ],
  { cwd: root, stdio: ["ignore", "inherit", "inherit"] },
);
if (web.exitCode !== 0) throw new Error("本番以外の画面を build できない");
