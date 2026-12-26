import { join } from "node:path";
import { requireLocalDatabase, withDatabaseName } from "../db/testing/local-database";
import { createTemporaryDatabase } from "../db/testing/temporary-database";
import { WORKER_DATABASE_PREFIX_ENV, workerDatabaseName } from "../db/testing/worker-database-name";

const WORKERS = 4;
const STUCK_TEST_AFTER_MS = 20_000;
const REPO_ROOT = join(import.meta.dir, "..");
const TREE_WITH_FRESH_SDK = "TAIMEI_AUTH_TREE_WITH_FRESH_SDK";

let running: Bun.Subprocess | undefined;
let interrupted = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    interrupted = true;
    running?.kill(signal);
  });
}

const run = async (command: string[], env: Record<string, string | undefined> = {}) => {
  if (interrupted) return 130;
  running = Bun.spawn(command, {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  });
  return running.exited;
};

const succeed = async (command: string[], env?: Record<string, string | undefined>) => {
  const exitCode = await run(command, env);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} が ${exitCode} で終わった`);
};

const url = process.env.DATABASE_URL ?? "";
requireLocalDatabase(url);
const prefix = `taimei_auth_test_${process.pid}`;
const templateName = `${prefix}_template`;
const databases: Awaited<ReturnType<typeof createTemporaryDatabase>>[] = [];
let exitCode = 1;
try {
  if (process.env[TREE_WITH_FRESH_SDK] !== REPO_ROOT)
    await succeed(["bun", "run", "build:packages"]);
  const template = await createTemporaryDatabase(url, templateName);
  databases.push(template);
  await succeed(["bun", "run", "db:migrate"], { DATABASE_URL: template.url });
  await succeed(["bun", "run", "db:migrate-manual"], { DATABASE_URL: template.url });
  for (let worker = 1; worker <= WORKERS; worker += 1) {
    databases.push(
      await createTemporaryDatabase(url, workerDatabaseName(prefix, worker), templateName),
    );
  }
  exitCode = await run(
    [
      "bun",
      "test",
      `--parallel=${WORKERS}`,
      "--no-isolate",
      `--timeout=${STUCK_TEST_AFTER_MS}`,
      ...Bun.argv.slice(2),
    ],
    {
      DATABASE_URL: withDatabaseName(url, templateName),
      [WORKER_DATABASE_PREFIX_ENV]: prefix,
      [TREE_WITH_FRESH_SDK]: REPO_ROOT,
    },
  );
} finally {
  for (const database of databases) await database.drop();
}
process.exit(exitCode);
