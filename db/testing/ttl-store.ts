import { sql } from "drizzle-orm";
import { db } from "../client";
import type { LocalDatabase } from "./local-database";

type Entry = { value: string; expiresAt: number | null };
type Change = (
  stored: Entry | null,
  now: number,
) => { readonly next: Entry | null | "keep"; readonly value: string | null };
type Transact = (key: string, change: Change) => Promise<string | null>;

export const postgresTtlStore = async <Backend>(
  _database: LocalDatabase,
  atomicBackend: (transact: Transact, ping: () => Promise<void>) => Backend,
): Promise<Backend> => {
  await db.execute(sql`DELETE FROM testing_ttl_store WHERE expires_at <= now()`);

  const transact: Transact = (key, change) =>
    db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext('testing_ttl_store'), hashtext(${key}))`,
      );
      const stored = (
        await tx.execute<Entry>(sql`
          SELECT value, (extract(epoch FROM expires_at) * 1000)::float8 AS "expiresAt"
          FROM testing_ttl_store WHERE key = ${key}`)
      ).rows[0];
      const { next, value } = change(stored ?? null, Date.now());
      if (next === null) {
        await tx.execute(sql`DELETE FROM testing_ttl_store WHERE key = ${key}`);
      } else if (next !== "keep") {
        await tx.execute(sql`
          INSERT INTO testing_ttl_store (key, value, expires_at)
          VALUES (${key}, ${next.value}, to_timestamp(${next.expiresAt}::float8 / 1000))
          ON CONFLICT (key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`);
      }
      return value;
    });

  return atomicBackend(transact, async () => {
    await db.execute(sql`SELECT 1`);
  });
};
