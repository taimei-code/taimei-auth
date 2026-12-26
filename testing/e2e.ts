import { join } from "node:path";
import { startServers } from "./servers";

const REPO_ROOT = join(import.meta.dir, "..");

const installBrowser = async () => {
  const install = () =>
    Bun.spawn(["bunx", "playwright", "install", "--only-shell", "chromium"], {
      cwd: REPO_ROOT,
      stdio: ["ignore", "ignore", "inherit"],
      timeout: 30_000,
    }).exited;
  if ((await install()) !== 0 && (await install()) !== 0) throw new Error("browser を入れられない");
};

const [servers] = await Promise.all([startServers(), installBrowser()]);
const playwright = Bun.spawn(["bunx", "playwright", "test", ...process.argv.slice(2)], {
  cwd: REPO_ROOT,
  stdio: ["inherit", "inherit", "inherit"],
  env: { ...process.env, ...servers.env },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => playwright.kill(signal));
}
const exitCode = await playwright.exited;
if (exitCode !== 0) console.error(servers.log());
await servers.stop();
process.exit(exitCode);
