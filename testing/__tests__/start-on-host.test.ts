import { describe, expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withDatabaseName } from "../../db/testing/local-database";
import { withTemporaryDatabase } from "../../db/testing/temporary-database";
import { OUTSIDE_PRODUCTION_ONLY_MESSAGE } from "../serve-only-outside-production";
import { unusedPort } from "./unused-port";

const REACHABLE_ONLY_IF_GUARDS_FAIL = "postgres://postgres@127.0.0.1:1/auth";

const GIVEN = {
  DATABASE_URL: REACHABLE_ONLY_IF_GUARDS_FAIL,
  TAIMEI_AUTH_URL: "http://auth.example.localhost:3100",
  TAIMEI_AUTH_COOKIE_DOMAIN: "example.localhost",
  TAIMEI_AUTH_CONSUMER_ORIGINS: "http://app.example.localhost:3000",
  TAIMEI_AUTH_APP_NAME: "example",
};

const startWith = (given: Readonly<Record<string, string>>) => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      `--preload=${join(import.meta.dir, "../redirect-hosts-plugin.ts")}`,
      join(import.meta.dir, "../start-on-host.ts"),
    ],
    { cwd: tmpdir(), env: { PATH: process.env.PATH ?? "", ...given } },
  );
  return {
    failed: result.exitCode !== 0,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

const without = (name: string) =>
  Object.fromEntries(Object.entries(GIVEN).filter(([given]) => given !== name));

describe("試験用の server の起動の command は、起動してはいけない時、migration を流す前に理由を出して 0 以外で終わる", () => {
  test.each([
    ...Object.keys(GIVEN).map((name) => [`${name} が無い`, without(name), name] as const),
    [
      "DATABASE_URL が手元の host の DB でない",
      { ...GIVEN, DATABASE_URL: "postgres://postgres@db.example.com:5432/auth" },
      'DB の host "db.example.com" は local の DB',
    ],
    [
      "APP_ENV=production が渡っている",
      { ...GIVEN, APP_ENV: "production" },
      OUTSIDE_PRODUCTION_ONLY_MESSAGE,
    ],
  ] as const)("%s", (_, given, reason) => {
    const { failed, stdout, stderr } = startWith(given);

    expect(failed).toBe(true);
    expect(stderr).toContain(reason);
    expect(`${stdout}${stderr}`).not.toContain("で終わった");
  });

  test("DB に taimei-auth のものでない migration の記録があると、記録を変えずに終わる", async () => {
    const database = `start_on_host_${process.pid}`;
    await withTemporaryDatabase(database, async () => {
      const url = withDatabaseName(process.env.DATABASE_URL ?? "", database);
      await using consumer = new Bun.SQL(url);
      await consumer`CREATE SCHEMA drizzle`;
      await consumer`CREATE TABLE drizzle.__drizzle_migrations (id serial, hash text, created_at bigint)`;
      await consumer`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('consumer', 1)`;

      const { failed, stderr } = startWith({
        ...GIVEN,
        DATABASE_URL: url,
        TAIMEI_AUTH_PORT: String(unusedPort()),
      });

      expect(failed).toBe(true);
      expect(stderr).toContain("taimei-auth のものでない表か migration がある");
      expect([
        ...(await consumer<{ hash: string }[]>`SELECT hash FROM drizzle.__drizzle_migrations`),
      ]).toEqual([{ hash: "consumer" }]);
    });
  });
});
