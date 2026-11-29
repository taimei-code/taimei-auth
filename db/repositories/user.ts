import { and, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import { activeCompanyOfMembership } from "../active-company";
import { db } from "../client";
import { company, membership, user } from "../schema";
import type { DbOrTx, DbTx } from "../transaction";
import { oldestJoinedFirst } from "./membership";

export type UserRow = typeof user.$inferSelect;

export async function findUserById(id: string): Promise<UserRow | undefined> {
  return db
    .select()
    .from(user)
    .where(eq(user.id, id))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function findUserByEmail(email: string): Promise<UserRow | undefined> {
  return db
    .select()
    .from(user)
    .where(eq(user.email, email))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function deleteUser(id: string, txOrDb: DbOrTx = db): Promise<UserRow | undefined> {
  return txOrDb
    .delete(user)
    .where(eq(user.id, id))
    .returning()
    .then((rows) => rows.at(0));
}

export async function updateUserLastUsedCompany(
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<void> {
  await txOrDb.update(user).set({ lastUsedCompanyId: companyId }).where(eq(user.id, userId));
}

export async function lockCurrentCompanyOf(
  tx: DbTx,
  userId: string,
): Promise<{ lastUsedCompanyId: string | null } | undefined> {
  return tx
    .select({ lastUsedCompanyId: user.lastUsedCompanyId })
    .from(user)
    .where(eq(user.id, userId))
    .for("no key update")
    .then((rows) => rows.at(0));
}

export async function findAbandonedSignupUserIds(
  olderThan: Date,
  txOrDb: DbOrTx = db,
): Promise<string[]> {
  const rows = await txOrDb
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        lt(user.createdAt, olderThan),
        notExists(
          txOrDb
            .select({ one: sql`1` })
            .from(membership)
            .innerJoin(company, activeCompanyOfMembership)
            .where(eq(membership.userId, user.id)),
        ),
      ),
    );
  return rows.map((r) => r.id);
}

export async function lockUsers(tx: DbTx, userIds: readonly string[]): Promise<void> {
  await tx
    .select({ id: user.id })
    .from(user)
    .where(inArray(user.id, [...userIds]))
    .orderBy(user.id)
    .for("update");
}

export async function reassignLastUsedCompanyAfterLeaving(
  companyId: string,
  userIds: readonly string[],
  tx: DbTx,
): Promise<void> {
  await lockUsers(tx, userIds);
  await tx
    .update(user)
    .set({
      lastUsedCompanyId: sql`(${tx
        .select({ companyId: membership.companyId })
        .from(membership)
        .innerJoin(company, activeCompanyOfMembership)
        .where(eq(membership.userId, user.id))
        .orderBy(...oldestJoinedFirst)
        .limit(1)})`,
    })
    .where(and(inArray(user.id, [...userIds]), eq(user.lastUsedCompanyId, companyId)));
}
