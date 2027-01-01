import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import journal from "../../drizzle/meta/_journal.json";
import { db, runWithRequestPool } from "../client";
import { mfaRecoveryCode, mfaTotp, user } from "../schema";
import { withDatabaseName } from "../testing/local-database";
import { withTemporaryDatabase } from "../testing/temporary-database";
import type { DbTx } from "../transaction";
import { failureOf } from "./failure-text";
import { inRolledBackTx } from "./rolled-back-tx";

const userId = "mfa-parent-test-u";
const CONSTRAINT = "mfa_recovery_code_user_id_mfa_totp_user_id_fk";
const MIGRATIONS = join(import.meta.dir, "..", "..", "drizzle");
const MIGRATION_TO_THE_REGISTRATION = "0018_illegal_fallen_one";

const codeOf = (id: string) => ({
  id: `${id}-code`,
  userId: id,
  codeCiphertext: "ct",
  codeIv: "iv",
  keyVersion: 1,
});

const insertUser = (tx: DbTx) =>
  tx.insert(user).values({ id: userId, name: "Parent", email: "mfa-parent-test@example.com" });

const insertRegistered = async (tx: DbTx) => {
  await insertUser(tx);
  await tx.insert(mfaTotp).values({
    userId,
    enrollmentId: "e-1",
    secretCiphertext: "ct",
    secretIv: "iv",
    keyVersion: 1,
  });
  await tx.insert(mfaRecoveryCode).values(codeOf(userId));
};

const codeCount = (tx: DbTx | typeof db) =>
  tx.$count(mfaRecoveryCode, eq(mfaRecoveryCode.userId, userId));

const migrationsBefore = (tag: string): string => {
  const folder = mkdtempSync(join(tmpdir(), "migrations-before-"));
  cpSync(MIGRATIONS, folder, { recursive: true });
  const target = journal.entries.find((entry) => entry.tag === tag);
  if (!target) throw new Error(`${tag} が journal に無い`);
  const entries = journal.entries.filter((entry) => entry.idx < target.idx);
  writeFileSync(join(folder, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }));
  return folder;
};

const onDatabaseBeforeTheMigration = async (use: () => Promise<void>) => {
  const name = `recovery_parent_test_${process.pid}`;
  const earlier = migrationsBefore(MIGRATION_TO_THE_REGISTRATION);
  try {
    await withTemporaryDatabase(name, () =>
      runWithRequestPool(withDatabaseName(process.env.DATABASE_URL!, name), async (pool) => {
        const disconnected: Promise<void>[] = [];
        pool.on("connect", (client) => {
          disconnected.push(new Promise((resolve) => client.once("end", resolve)));
        });
        try {
          await migrate(db, { migrationsFolder: earlier });
          await use();
        } finally {
          await pool.end();
          await Promise.all(disconnected);
        }
      }),
    );
  } finally {
    rmSync(earlier, { recursive: true, force: true });
  }
};

const isValidated = async () =>
  (
    await db.execute<{ convalidated: boolean }>(
      sql`SELECT convalidated FROM pg_constraint WHERE conname = ${CONSTRAINT}`,
    )
  ).rows.map((row) => row.convalidated);

describe("リカバリーコードは MFA の登録の子", () => {
  test("利用者を消すと、MFA の登録とリカバリーコードも消える", () =>
    inRolledBackTx(async (tx) => {
      await insertRegistered(tx);

      await tx.delete(user).where(eq(user.id, userId));

      expect(await codeCount(tx)).toBe(0);
    }));

  test("MFA の登録を消すと、リカバリーコードも消える", () =>
    inRolledBackTx(async (tx) => {
      await insertRegistered(tx);

      await tx.delete(mfaTotp).where(eq(mfaTotp.userId, userId));

      expect(await codeCount(tx)).toBe(0);
    }));

  test("MFA を登録していない利用者のリカバリーコードは書けない", () =>
    inRolledBackTx(async (tx) => {
      await insertUser(tx);

      const failure = await failureOf(() => tx.insert(mfaRecoveryCode).values(codeOf(userId)));

      expect(failure).toContain(CONSTRAINT);
    }));
});

describe("リカバリーコードの親を登録に替える migration", () => {
  test.each<[string, (tx: DbTx) => Promise<void>, number]>([
    ["行が 1 つも無い", async () => {}, 0],
    ["どのコードにも登録がある", insertRegistered, 1],
  ])("%s DB では、制約を検証済みにする", (_, seed, codes) =>
    onDatabaseBeforeTheMigration(async () => {
      await db.transaction(seed);

      await migrate(db, { migrationsFolder: MIGRATIONS });

      expect(await isValidated()).toEqual([true]);
      expect(await codeCount(db)).toBe(codes);
    }),
  );

  test("登録の無いコードが残る DB でも止まらず、行を消さず、制約は未検証のまま残って新しい行に効く", () =>
    onDatabaseBeforeTheMigration(async () => {
      await db.transaction(async (tx) => {
        await insertUser(tx);
        await tx.insert(mfaRecoveryCode).values(codeOf(userId));
      });

      await migrate(db, { migrationsFolder: MIGRATIONS });

      expect(await isValidated()).toEqual([false]);
      expect(await codeCount(db)).toBe(1);
      const added = { ...codeOf(userId), id: "mfa-parent-test-second" };
      const failure = await failureOf(() => db.insert(mfaRecoveryCode).values(added));
      expect(failure).toContain(CONSTRAINT);
    }));
});
