import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Schema } from "effect";
import { requireLocalDatabase, withDatabaseName } from "../../db/testing/local-database";
import { withTemporaryDatabase } from "../../db/testing/temporary-database";
import { unusedPort } from "../__tests__/unused-port";

const COMMAND = "taimei-auth-testing";
const root = path.join(import.meta.dir, "../..");

const { DATABASE_URL: maintenanceUrl } = Schema.decodeUnknownSync(
  Schema.Struct({ DATABASE_URL: Schema.NonEmptyString }),
)(process.env);
requireLocalDatabase(maintenanceUrl);

const succeed = (command: string[], cwd: string, env: Readonly<Record<string, string>> = {}) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, {
    cwd,
    env: { ...process.env, ...env },
  });
  if (exitCode !== 0) {
    throw new Error(`${command.join(" ")} が失敗した\n${stdout.toString()}${stderr.toString()}`);
  }
  return stdout.toString();
};

const responds = (url: string) =>
  fetch(url, { signal: AbortSignal.timeout(2_000) }).then(
    ({ ok }) => ok,
    () => false,
  );

const listeningAddresses = (port: number) =>
  succeed(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fn"], root)
    .split("\n")
    .filter((line) => line.startsWith("n"))
    .map((line) => line.slice(1));

const installPacked = (directory: string) => {
  const [{ filename, size }] = Schema.decodeSync(
    Schema.fromJsonString(
      Schema.Tuple([Schema.Struct({ filename: Schema.String, size: Schema.Finite })]),
    ),
  )(
    succeed(
      ["npm", "pack", "--json", "--ignore-scripts", "--pack-destination", directory],
      path.join(root, "packages/auth-client-non-production"),
    ),
  );
  succeed(["tar", "xzf", filename], directory);
  return { packageDir: path.join(directory, "package"), size };
};

const commandOf = async (packageDir: string) => {
  const { bin } = Schema.decodeUnknownSync(
    Schema.Struct({ bin: Schema.Struct({ [COMMAND]: Schema.String }) }),
  )(await Bun.file(path.join(packageDir, "package.json")).json());
  return path.join(packageDir, bin[COMMAND]);
};

const untilHealthy = async (server: Bun.Subprocess, authUrl: string) => {
  const deadline = Date.now() + 30_000;
  while (!(await responds(`${authUrl}/health`))) {
    if (server.exitCode !== null || Date.now() > deadline) {
      server.kill();
      throw new Error("試験用の server が /health に答えない");
    }
    await Bun.sleep(100);
  }
};

const succeedsAt = async (url: string) => {
  const { status } = await fetch(url);
  if (status !== 200) throw new Error(`${url} が ${status} を返す`);
};

const startAndSignIn = async (directory: string, databaseUrl: string) => {
  const { packageDir, size } = installPacked(directory);
  const command = [process.execPath, "--no-env-file", "--no-install", await commandOf(packageDir)];
  const port = unusedPort();
  const authUrl = `http://localhost:${port}`;
  const env = {
    DATABASE_URL: databaseUrl,
    TAIMEI_AUTH_URL: authUrl,
    TAIMEI_AUTH_COOKIE_DOMAIN: "",
    TAIMEI_AUTH_CONSUMER_ORIGINS: "http://localhost:3000",
    TAIMEI_AUTH_APP_NAME: "packed-server",
    TAIMEI_AUTH_PORT: String(port),
  };
  const start = async () => {
    const server = Bun.spawn(command, {
      cwd: directory,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    await untilHealthy(server, authUrl);
    return server;
  };
  const server = await start();
  console.log(`ok: pack した package (圧縮して ${size} byte) だけで、空の DB から起動する`);

  const addresses = listeningAddresses(port);
  if (addresses.join() !== `127.0.0.1:${port}`) {
    throw new Error(`試験用の server が ${addresses.join()} で待ち受けている`);
  }
  console.log("ok: 待ち受けは 127.0.0.1 だけ");

  const second = Bun.spawnSync(command, { cwd: directory, env });
  if (second.exitCode === 0 || !second.stderr.toString().includes(`port ${port} を別の process`)) {
    throw new Error(`使用中の port で 2 つ目が起動した\n${second.stderr.toString()}`);
  }
  console.log("ok: 使用中の port では、理由を出して止まる");

  await succeedsAt(`${authUrl}/auth/`);
  await succeedsAt(`${authUrl}/auth/assets/non-production-pages.js`);
  console.log("ok: 共通ログイン画面と、開発者ホームの script を配る");

  process.stdout.write(
    succeed(["bun", "testing/smoke/consumer-api.ts"], root, { TAIMEI_AUTH_URL: authUrl }),
  );

  server.kill();
  await server.exited;
  const restarted = await start();
  console.log("ok: 前に使った DB でも起動し直せる");
  restarted.kill();
  await restarted.exited;
};

const directory = mkdtempSync(path.join(tmpdir(), "packed-server-"));
const database = `packed_server_${process.pid}`;
await withTemporaryDatabase(database, () =>
  startAndSignIn(directory, withDatabaseName(maintenanceUrl, database)),
).finally(() => rmSync(directory, { recursive: true, force: true }));
process.exit(0);
