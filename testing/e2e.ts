import { join } from "node:path";
import { run, startServers } from "./servers";

const REPO_ROOT = join(import.meta.dir, "..");

const timed = async <A>(name: string, work: Promise<A>): Promise<A> => {
  const started = performance.now();
  const done = await work;
  console.log(`  ${name} ${((performance.now() - started) / 1000).toFixed(1)}s`);
  return done;
};

const [servers] = await Promise.all([
  timed("server", startServers()),
  timed("browser", run(["bunx", "playwright", "install", "--only-shell", "chromium"])),
]);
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
