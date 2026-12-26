import { randomUUID } from "node:crypto";
import { mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { requireLocalDatabase, withDatabaseName } from "../db/testing/local-database";
import { createTemporaryDatabase } from "../db/testing/temporary-database";

const REPO_ROOT = join(import.meta.dir, "..");
const START_DEADLINE_MS = 30_000;
const PROBE_DEADLINE_MS = 2_000;
const CLEANUP_DEADLINE_MS = 3_000;
const LOOPBACK = "127.0.0.1";
const INTERRUPTED = 130;

type Servers = {
  readonly env: { readonly AUTH_BASE_URL: string };
  readonly logPath: string;
  readonly exited: Promise<void>;
  readonly stop: () => Promise<void>;
};

const portChosenByTheOs = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const probe = createServer().on("error", reject);
    probe.listen(0, LOOPBACK, () => {
      const address = probe.address();
      probe.close(() => {
        if (typeof address === "object" && address !== null) resolve(address.port);
        else reject(new Error("no port was assigned"));
      });
    });
  });

export const run = async (
  command: string[],
  env: Record<string, string | undefined> = process.env,
): Promise<void> => {
  const child = Bun.spawn(command, { cwd: REPO_ROOT, env, stdout: "ignore", stderr: "pipe" });
  const [exitCode, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} が ${exitCode} で終わった\n${stderr}`);
};

const migrate = async (databaseUrl: string): Promise<void> => {
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  await run(["bun", "run", "db:migrate"], env);
  await run(["bun", "run", "db:migrate-manual"], env);
};

const workerEnv = (databaseUrl: string, state: string, baseUrl: string) => ({
  ...process.env,
  MFA_TOTP_ENCRYPTION_KEYS:
    process.env.MFA_TOTP_ENCRYPTION_KEYS || "v1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
  AUTH_SECRET: process.env.AUTH_SECRET || "test-auth-secret-for-bun-test-and-e2e-32chars",
  APP_ENV: "development",
  APP_NAME: process.env.APP_NAME || "taimei",
  PORT: new URL(baseUrl).port,
  DEV_IP: LOOPBACK,
  DEV_ENV_FILE: join(state, "dev.env"),
  DATABASE_URL: databaseUrl,
  AUTH_SERVICE_URL: baseUrl,
  AUTH_TRUSTED_ORIGINS: baseUrl,
  AUTH_COOKIE_DOMAIN: "",
  X_LOCAL_OBSERVABILITY: "false",
});

const spawnWorker = (databaseUrl: string, state: string, baseUrl: string) => {
  const logPath = join(state, "server.log");
  const logFile = openSync(logPath, "a");
  const worker = Bun.spawn(
    [
      ...["bash", "scripts/wrangler-dev.sh", "--config", "testing/wrangler.jsonc"],
      ...["--persist-to", state, "--inspector-port", "0"],
      ...["--define", "TAIMEI_AUTH_E2E_LOGIN_LINKS:true"],
    ],
    {
      cwd: REPO_ROOT,
      detached: true,
      stdin: "ignore",
      stdout: logFile,
      stderr: logFile,
      env: workerEnv(databaseUrl, state, baseUrl),
    },
  );
  const signalGroupIfAlive = (signal: "TERM" | "KILL") =>
    Bun.spawnSync(["kill", `-${signal}`, "--", `-${worker.pid}`], { stderr: "ignore" });
  return {
    logPath,
    exited: worker.exited.then(() => {}),
    hasExited: () => worker.exitCode !== null || worker.signalCode !== null,
    stop: async () => {
      signalGroupIfAlive("TERM");
      await Promise.race([worker.exited, Bun.sleep(CLEANUP_DEADLINE_MS)]);
      signalGroupIfAlive("KILL");
      await worker.exited;
    },
  };
};

const isHealthy = (baseUrl: string): Promise<boolean> =>
  fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(PROBE_DEADLINE_MS) }).then(
    ({ ok }) => ok,
    () => false,
  );

const untilHealthy = async (baseUrl: string, hasExited: () => boolean): Promise<void> => {
  const deadline = Date.now() + START_DEADLINE_MS;
  while (Date.now() < deadline && !hasExited()) {
    if (await isHealthy(baseUrl)) return;
    await Bun.sleep(50);
  }
  throw new Error(`auth の server が ${baseUrl}/health に答えない`);
};

const startServers = async (): Promise<Servers> => {
  const url = process.env.DATABASE_URL ?? "";
  requireLocalDatabase(url);
  const name = `e2e_${randomUUID().replaceAll("-", "")}`;
  const state = join(REPO_ROOT, ".wrangler", "e2e", name);
  const database = await createTemporaryDatabase(name);
  let worker: ReturnType<typeof spawnWorker> | undefined;
  const stop = async () => {
    await worker?.stop();
    await database.drop();
    rmSync(state, { recursive: true, force: true });
  };
  try {
    const databaseUrl = withDatabaseName(url, name);
    await migrate(databaseUrl);
    mkdirSync(state, { recursive: true });
    const baseUrl = `http://localhost:${await portChosenByTheOs()}`;
    worker = spawnWorker(databaseUrl, state, baseUrl);
    await untilHealthy(baseUrl, worker.hasExited);
    return {
      env: { AUTH_BASE_URL: baseUrl },
      logPath: worker.logPath,
      exited: worker.exited,
      stop,
    };
  } catch (error) {
    if (worker) console.error(readFileSync(worker.logPath, "utf8"));
    await stop();
    throw error;
  }
};

export const withServers = async (
  use: (servers: Omit<Servers, "stop">, interrupted: Promise<void>) => Promise<number>,
): Promise<number> => {
  let isInterrupted = false;
  const interrupted = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
      process.on(signal, () => {
        isInterrupted = true;
        resolve();
      });
    }
  });
  const { stop, ...servers } = await startServers();
  try {
    return isInterrupted ? INTERRUPTED : await use(servers, interrupted);
  } finally {
    await stop();
  }
};
