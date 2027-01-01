import { and, eq, inArray, lt, notExists, sql } from "drizzle-orm";
import { activeCompanyOfMembership } from "../active-company";
import { db } from "../client";
import { company, membership, user } from "../schema";
import { type DbTx, firstRow } from "../transaction";
import { oldestJoinedFirst } from "./membership";

export type UserRow = typeof user.$inferSelect;

export const findUserById = async (id: string) =>
  db.select().from(user).where(eq(user.id, id)).limit(1).then(firstRow);

export const deleteUser = async (tx: DbTx, id: string) =>
  tx.delete(user).where(eq(user.id, id)).returning().then(firstRow);

export async function updateUserLastUsedCompany(
  tx: DbTx,
  userId: string,
  companyId: string,
): Promise<void> {
  await tx.update(user).set({ lastUsedCompanyId: companyId }).where(eq(user.id, userId));
}

export const lockCurrentCompanyOf = async (tx: DbTx, userId: string) =>
  tx
    .select({ lastUsedCompanyId: user.lastUsedCompanyId })
    .from(user)
    .where(eq(user.id, userId))
    .for("no key update")
    .then(firstRow);

export const findAbandonedSignupUserIds = async (olderThan: Date) =>
  db
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        lt(user.createdAt, olderThan),
        notExists(
          db
            .select({ one: sql`1` })
            .from(membership)
            .innerJoin(company, activeCompanyOfMembership)
            .where(eq(membership.userId, user.id)),
        ),
      ),
    )
    .then((rows) => rows.map((r) => r.id));

export async function lockUsers(tx: DbTx, userIds: readonly string[]): Promise<void> {
  await tx
    .select({ id: user.id })
    .from(user)
    .where(inArray(user.id, [...userIds]))
    .orderBy(user.id)
    .for("update");
}

export async function reassignLastUsedCompanyAfterLeaving(
  tx: DbTx,
  companyId: string,
  userIds: readonly string[],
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
