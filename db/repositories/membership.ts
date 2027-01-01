import { and, asc, eq, exists, getTableColumns, inArray, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompanyOfMembership } from "../active-company";
import { db } from "../client";
import { company, membership, type Role, user } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";
import type { LockedCompany } from "./company";

export const generateMembershipId = (): string => `mbr_${nanoid(24)}`;

export async function lockMembershipChangesOfUser(tx: DbTx, userId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
}

const membershipOf = (userId: string, companyId: string) =>
  and(eq(membership.userId, userId), eq(membership.companyId, companyId));

export const oldestJoinedFirst = [asc(membership.joinedAt), asc(membership.id)] as const;

export type MembershipRow = typeof membership.$inferSelect;
export type { Role };

export type InviterSeen =
  | { readonly _tag: "Demoted"; readonly role: Exclude<Role, "OWNER"> }
  | { readonly _tag: "Missing" };

export type CurrentCompany = { readonly companyId: string; readonly role: Role };

export const findActiveMembershipsByUserId = async (userId: string) =>
  db
    .select({
      ...getTableColumns(membership),
      companyName: company.name,
      companyOrgCode: company.orgCode,
    })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(eq(membership.userId, userId))
    .orderBy(...oldestJoinedFirst);

const rowCount = { count: sql<number>`count(*)::int` };
const countedIn = (rows: { count: number }[]) => rows.at(0)?.count ?? 0;

const activeMembershipCount = async (connection: DbOrTx, userId: string) =>
  connection
    .select(rowCount)
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(eq(membership.userId, userId))
    .then(countedIn);

export const countActiveMembershipsByUserId = async (userId: string) =>
  activeMembershipCount(db, userId);

export const countActiveMembershipsIn = async (tx: DbTx, userId: string) =>
  activeMembershipCount(tx, userId);

export const removeMembershipsOfCompany = async (locked: LockedCompany) =>
  locked.tx.delete(membership).where(eq(membership.companyId, locked.row.id)).returning();

const memberColumns = {
  membershipId: membership.id,
  userId: membership.userId,
  userName: user.name,
  userEmail: user.email,
  role: membership.role,
  joinedAt: membership.joinedAt,
};

export const findMembersByCompanyId = async (companyId: string) =>
  db
    .select(memberColumns)
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.companyId, companyId))
    .orderBy(...oldestJoinedFirst);

export type MemberRow = Awaited<ReturnType<typeof findMembersByCompanyId>>[number];

export const findCurrentCompanyMembers = async (userId: string, companyId: string) => {
  const callerIsMember = db
    .select({ one: sql`1` })
    .from(membership)
    .where(membershipOf(userId, companyId));
  return db
    .select(memberColumns)
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(eq(membership.companyId, companyId), exists(callerIsMember)))
    .orderBy(...oldestJoinedFirst);
};

type MembershipsSeenWithCompany = {
  readonly activationStatus: (typeof company.$inferSelect)["activationStatus"];
  readonly memberUserIds: readonly string[];
};

export async function findMembershipsSeenWithCompany(
  companyId: string,
  userIds: readonly string[],
): Promise<MembershipsSeenWithCompany | undefined> {
  const rows = await db
    .select({ activationStatus: company.activationStatus, memberUserId: membership.userId })
    .from(company)
    .leftJoin(
      membership,
      and(eq(membership.companyId, company.id), inArray(membership.userId, [...userIds])),
    )
    .where(eq(company.id, companyId));
  const first = rows.at(0);
  if (first === undefined) return undefined;
  return {
    activationStatus: first.activationStatus,
    memberUserIds: rows.flatMap(({ memberUserId }) =>
      memberUserId === null ? [] : [memberUserId],
    ),
  };
}

const membershipRow = async (connection: DbOrTx, userId: string, companyId: string) =>
  connection
    .select()
    .from(membership)
    .where(membershipOf(userId, companyId))
    .limit(1)
    .then(firstRow);

export const findMembership = async (userId: string, companyId: string) =>
  membershipRow(db, userId, companyId);

export const findMembershipIn = async (locked: LockedCompany, userId: string) =>
  membershipRow(locked.tx, userId, locked.row.id);

export const lockMembershipForShare = async (tx: DbTx, userId: string, companyId: string) =>
  tx
    .select({ role: membership.role })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(membershipOf(userId, companyId))
    .limit(1)
    .for("share", { of: membership })
    .then(firstRow);

export const insertMembership = async (
  tx: DbTx,
  params: { id: string; userId: string; companyId: string; role: Role },
) =>
  tx
    .insert(membership)
    .values(params)
    .returning()
    .then((rows) => insertedRow(rows, "membership"));

export const updateMembershipRole = async (locked: LockedCompany, userId: string, role: Role) =>
  locked.tx
    .update(membership)
    .set({ role })
    .where(membershipOf(userId, locked.row.id))
    .returning()
    .then(firstRow);

export const deleteMembership = async (locked: LockedCompany, userId: string) =>
  locked.tx
    .delete(membership)
    .where(membershipOf(userId, locked.row.id))
    .returning()
    .then(firstRow);

export const countOwnerMemberships = async (locked: LockedCompany) =>
  locked.tx
    .select(rowCount)
    .from(membership)
    .where(and(eq(membership.companyId, locked.row.id), eq(membership.role, "OWNER")))
    .then(countedIn);

export async function findCompaniesBlockingUserDeletion(tx: DbTx, userId: string) {
  const ownerCountByCompany = tx
    .select({
      companyId: membership.companyId,
      ownerCount: sql<number>`count(*)::int`.as("owner_count"),
    })
    .from(membership)
    .where(eq(membership.role, "OWNER"))
    .groupBy(membership.companyId)
    .as("owner_counts");

  return tx
    .select({ companyId: company.id })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .innerJoin(ownerCountByCompany, eq(ownerCountByCompany.companyId, membership.companyId))
    .where(
      and(
        eq(membership.userId, userId),
        eq(membership.role, "OWNER"),
        eq(ownerCountByCompany.ownerCount, 1),
      ),
    );
}
