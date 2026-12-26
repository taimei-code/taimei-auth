import { join } from "node:path";
import { run, startServers } from "./servers";

const REPO_ROOT = join(import.meta.dir, "..");

let playwright: Bun.Subprocess | undefined;
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    interrupted = true;
    playwright?.kill(signal);
  });
}

const [started, browser] = await Promise.allSettled([
  startServers(),
  run(["bunx", "playwright", "install", "--only-shell", "chromium"]),
]);
if (started.status === "rejected") throw started.reason;
const servers = started.value;
if (interrupted || browser.status === "rejected") {
  await servers.stop();
  throw browser.status === "rejected" ? browser.reason : new Error("途中で止められた");
}

playwright = Bun.spawn(["bunx", "playwright", "test", ...process.argv.slice(2)], {
  cwd: REPO_ROOT,
  stdio: ["inherit", "inherit", "inherit"],
  env: { ...process.env, ...servers.env },
});
const exitCode = await playwright.exited;
if (exitCode !== 0) console.error(servers.log());
await servers.stop();
process.exit(exitCode);
