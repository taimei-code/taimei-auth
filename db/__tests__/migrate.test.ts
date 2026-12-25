import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { withDatabaseName } from "../testing/local-database";

const repoRoot = join(import.meta.dir, "..", "..");

const runMigrate = (databaseUrl: string) => {
  const result = Bun.spawnSync(["bun", "run", "db:migrate"], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
};

const localDatabaseUrl = process.env.DATABASE_URL!;

const appliedMigrationCount = async () =>
  (
    await db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`,
    )
  ).rows[0]?.n;

describe("bun run db:migrate", () => {
  test.each([
    [
      "DB に接続できない時は、接続の失敗の code",
      "postgres://postgres@127.0.0.1:1/auth",
      "ECONNREFUSED",
    ],
    ["DATABASE_URL が空の時は、DATABASE_URL を名指した文言", "", "set DATABASE_URL"],
    [
      "DB が無い時は、Postgres の error code",
      withDatabaseName(localDatabaseUrl, "migrate_test_no_such_database"),
      "3D000",
    ],
  ])("%sを出して、0 以外で終わる", (_, url, expected) => {
    const { exitCode, output } = runMigrate(url);

    expect(exitCode).not.toBe(0);
    expect(output).toContain(expected);
  });

  test("適用済みの DB に流すと、何も適用せず 0 で終わる", async () => {
    const before = await appliedMigrationCount();
    const { exitCode } = runMigrate(localDatabaseUrl);
    expect(exitCode).toBe(0);
    expect(await appliedMigrationCount()).toBe(before);
  });
});
