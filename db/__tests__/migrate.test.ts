import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { SQL } from "bun";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { withDatabaseName } from "../testing/local-database";
import { withTemporaryDatabase } from "../testing/temporary-database";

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

const onMigratedDatabase = (
  use: (migrated: SQL, first: ReturnType<typeof runMigrate>, url: string) => Promise<void>,
) => {
  const name = `migrate_test_empty_${process.pid}`;
  return withTemporaryDatabase(name, async () => {
    const url = withDatabaseName(localDatabaseUrl, name);
    const first = runMigrate(url);
    const migrated = new SQL(url);
    try {
      await use(migrated, first, url);
    } finally {
      await migrated.end();
    }
  });
};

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

  test("空の DB に流すと、drizzle の migration に続けて drizzle/manual/ の trigger も当て、未検証の制約が無いことを log に出す", () =>
    onMigratedDatabase(async (migrated, { exitCode, output }) => {
      expect(exitCode).toBe(0);
      const triggers = await migrated<{ tgname: string }[]>`
        SELECT tgname FROM pg_trigger WHERE NOT tgisinternal ORDER BY tgname`;
      expect(triggers.map(({ tgname }) => tgname)).toEqual([
        "account_password_change_bumps_user_revision",
        "user_bump_revision_on_update",
      ]);
      expect(output).toContain("constraints not validated: none");
    }));

  test("NOT VALID のまま残る制約があると、表と制約の名前を log に出して 0 で終わる", () =>
    onMigratedDatabase(async (migrated, _, url) => {
      await migrated`ALTER TABLE company ADD CONSTRAINT probe_named CHECK (name <> '') NOT VALID`;

      const { exitCode, output } = runMigrate(url);

      expect(exitCode).toBe(0);
      expect(output).toContain("constraints not validated: company.probe_named");
    }));

  test("適用済みの DB に流すと、何も適用せず 0 で終わる", async () => {
    const before = await appliedMigrationCount();
    const { exitCode } = runMigrate(localDatabaseUrl);
    expect(exitCode).toBe(0);
    expect(await appliedMigrationCount()).toBe(before);
  });
});
