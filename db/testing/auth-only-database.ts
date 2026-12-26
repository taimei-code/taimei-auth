import { type SQL, sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { db } from "../client";

const isTrue = async (condition: SQL): Promise<boolean> => {
  const { rows } = await db.execute<{ holds: boolean }>(sql`SELECT ${condition} AS holds`);
  return rows[0]?.holds === true;
};

const isEmpty = () =>
  isTrue(
    sql`NOT EXISTS (SELECT FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema'))`,
  );

const isMigratedByAuth = async (migrationsFolder: string): Promise<boolean> => {
  const [first] = readMigrationFiles({ migrationsFolder });
  return (
    (await isTrue(sql`to_regclass('drizzle.__drizzle_migrations') IS NOT NULL`)) &&
    isTrue(
      sql`(SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at LIMIT 1) = ${first?.hash}`,
    )
  );
};

export const requireAuthOnlyDatabase = async (migrationsFolder: string): Promise<void> => {
  if ((await isEmpty()) || (await isMigratedByAuth(migrationsFolder))) return;
  throw new Error(
    "DATABASE_URL の DB に taimei-auth のものでない表か migration がある。migration の記録を共有して壊すので、taimei-auth だけが使う空の DB を渡す",
  );
};
