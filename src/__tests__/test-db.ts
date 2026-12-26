import { Context, Effect, Layer } from "effect";
import * as lockWaits from "@/db/testing/lock-waits";
import * as migrationStatus from "@/db/testing/migration-status";
import * as read from "@/db/testing/read";
import { createSeed, ids } from "@/db/testing/seed";
import { type LiftedModule, liftAll } from "../errors";

export class TestDb extends Context.Service<
  TestDb,
  LiftedModule<ReturnType<typeof createSeed>> &
    LiftedModule<typeof read> & { readonly ids: ReturnType<typeof ids> }
>()("taimei/TestDb") {}

export const testDbLayer = (prefix: string): Layer.Layer<TestDb> =>
  Layer.succeed(TestDb, {
    ...liftAll(createSeed(prefix)),
    ...liftAll(read),
    ids: ids(prefix),
  });

export const seedUser = (...args: Parameters<TestDb["Service"]["seedUser"]>) =>
  TestDb.use((db) => db.seedUser(...args));

export const ownerIdsOf = (companyId: string) =>
  TestDb.use((db) => db.readMembershipsOfCompany(companyId)).pipe(
    Effect.map((rows) => rows.filter((m) => m.role === "OWNER").map((m) => m.userId)),
  );

export const testDbMigrations = liftAll(migrationStatus);

export const testDbLockWaits = liftAll(lockWaits);
