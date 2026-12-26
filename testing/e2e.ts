import { readFileSync } from "node:fs";
import { join } from "node:path";
import { run, withServers } from "./servers";

const REPO_ROOT = join(import.meta.dir, "..");

const browserInstall = run(["bash", "e2e/install-browser.sh"]).then(
  () => undefined,
  (error: unknown) => ({ error }),
);

process.exit(
  await withServers(async ({ env, logPath }, interrupted) => {
    const failed = await browserInstall;
    if (failed) throw failed.error;
    const playwright = Bun.spawn(["bunx", "playwright", "test", ...process.argv.slice(2)], {
      cwd: REPO_ROOT,
      stdio: ["inherit", "inherit", "inherit"],
      env: { ...process.env, ...env },
    });
    void interrupted.then(() => playwright.kill("SIGINT"));
    const exitCode = await playwright.exited;
    if (exitCode !== 0) console.error(readFileSync(logPath, "utf8"));
    return exitCode;
  }),
);
