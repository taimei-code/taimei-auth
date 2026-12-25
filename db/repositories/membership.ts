import { and, asc, eq, exists, getTableColumns, inArray, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompanyOfMembership } from "../active-company";
import { db } from "../client";
import { company, membership, type Role, user } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";

export const generateMembershipId = (): string => `mbr_${nanoid(24)}`;

export async function lockMembershipChangesOfUser(tx: DbTx, userId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
}

async function lockOwnerMembershipsWhereCompany(tx: DbTx, companyCondition: SQL): Promise<void> {
  await tx.execute(
    sql`SELECT id FROM membership WHERE role = 'OWNER' AND ${companyCondition} ORDER BY id FOR UPDATE`,
  );
}

export const lockOwnerMembershipsOfCompany = (tx: DbTx, companyId: string): Promise<void> =>
  lockOwnerMembershipsWhereCompany(tx, sql`company_id = ${companyId}`);

export const lockOwnerMembershipsOfUserCompanies = (tx: DbTx, userId: string): Promise<void> =>
  lockOwnerMembershipsWhereCompany(
    tx,
    sql`company_id IN (SELECT company_id FROM membership WHERE user_id = ${userId})`,
  );

const membershipOf = (userId: string, companyId: string) =>
  and(eq(membership.userId, userId), eq(membership.companyId, companyId));

export const oldestJoinedFirst = [asc(membership.joinedAt), asc(membership.id)] as const;

export type MembershipRow = typeof membership.$inferSelect;
export type { Role };

export type InviterSeen =
  | { readonly _tag: "Demoted"; readonly role: Exclude<Role, "OWNER"> }
  | { readonly _tag: "Missing" };

export type CurrentCompany = { readonly companyId: string; readonly role: Role };

export const findActiveMembershipsByUserId = async (userId: string, txOrDb: DbOrTx = db) =>
  txOrDb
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

export const countActiveMembershipsByUserId = async (userId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .select(rowCount)
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(eq(membership.userId, userId))
    .then(countedIn);

export const removeMembershipsOfCompany = async (companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb.delete(membership).where(eq(membership.companyId, companyId)).returning();

const memberColumns = {
  membershipId: membership.id,
  userId: membership.userId,
  userName: user.name,
  userEmail: user.email,
  role: membership.role,
  joinedAt: membership.joinedAt,
};

export const findMembersByCompanyId = async (companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .select(memberColumns)
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.companyId, companyId))
    .orderBy(...oldestJoinedFirst);

export type MemberRow = Awaited<ReturnType<typeof findMembersByCompanyId>>[number];

export const findCurrentCompanyMembers = async (
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
) => {
  const callerIsMember = txOrDb
    .select({ one: sql`1` })
    .from(membership)
    .where(membershipOf(userId, companyId));
  return txOrDb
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
  txOrDb: DbOrTx = db,
): Promise<MembershipsSeenWithCompany | undefined> {
  const rows = await txOrDb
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

export const findMembership = async (userId: string, companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb.select().from(membership).where(membershipOf(userId, companyId)).limit(1).then(firstRow);

export const lockMembershipForShare = async (tx: DbTx, userId: string, companyId: string) =>
  tx
    .select({ role: membership.role })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(membershipOf(userId, companyId))
    .limit(1)
    .for("share")
    .then(firstRow);

export const insertMembership = async (
  params: { id: string; userId: string; companyId: string; role: Role },
  txOrDb: DbOrTx = db,
) =>
  txOrDb
    .insert(membership)
    .values(params)
    .returning()
    .then((rows) => insertedRow(rows, "membership"));

export const updateMembershipRole = async (
  userId: string,
  companyId: string,
  role: Role,
  txOrDb: DbOrTx = db,
) =>
  txOrDb
    .update(membership)
    .set({ role })
    .where(membershipOf(userId, companyId))
    .returning()
    .then(firstRow);

export const deleteMembership = async (userId: string, companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb.delete(membership).where(membershipOf(userId, companyId)).returning().then(firstRow);

export const countOwnerMemberships = async (tx: DbTx, companyId: string) =>
  tx
    .select(rowCount)
    .from(membership)
    .where(and(eq(membership.companyId, companyId), eq(membership.role, "OWNER")))
    .then(countedIn);

export async function findCompaniesBlockingUserDeletion(userId: string, tx: DbTx) {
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
