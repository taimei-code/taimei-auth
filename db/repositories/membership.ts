import { and, asc, eq, exists, inArray, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompanyOfMembership } from "../active-company";
import { db } from "../client";
import { company, membership, type OrgCode, type Role, user } from "../schema";
import type { DbOrTx, DbTx } from "../transaction";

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

export const oldestJoinedFirst = [asc(membership.joinedAt), asc(membership.id)] as const;

export type MembershipRow = typeof membership.$inferSelect;
export type { Role };

export type InviterSeen =
  | { readonly _tag: "Demoted"; readonly role: Exclude<Role, "OWNER"> }
  | { readonly _tag: "Missing" };

export type CurrentCompany = { readonly companyId: string; readonly role: Role };

export type MembershipWithCompany = MembershipRow & {
  companyName: string;
  companyOrgCode: OrgCode;
};

export async function findActiveMembershipsByUserId(
  userId: string,
  txOrDb: DbOrTx = db,
): Promise<MembershipWithCompany[]> {
  return txOrDb
    .select({
      id: membership.id,
      userId: membership.userId,
      companyId: membership.companyId,
      role: membership.role,
      joinedAt: membership.joinedAt,
      createdAt: membership.createdAt,
      updatedAt: membership.updatedAt,
      companyName: company.name,
      companyOrgCode: company.orgCode,
    })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(eq(membership.userId, userId))
    .orderBy(...oldestJoinedFirst);
}

export async function findCurrentCompanyOfUser(
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<CurrentCompany | undefined> {
  return txOrDb
    .select({ companyId: membership.companyId, role: membership.role })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function countActiveMembershipsByUserId(
  userId: string,
  txOrDb: DbOrTx = db,
): Promise<number> {
  const rows = await txOrDb
    .select({ count: sql<number>`count(*)::int` })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(eq(membership.userId, userId));
  return rows.at(0)?.count ?? 0;
}

export async function removeMembershipsOfCompany(
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<MembershipRow[]> {
  return txOrDb.delete(membership).where(eq(membership.companyId, companyId)).returning();
}

export type MemberRow = {
  membershipId: string;
  userId: string;
  userName: string;
  userEmail: string;
  role: Role;
  joinedAt: Date;
};

export async function findMembersByCompanyId(
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<MemberRow[]> {
  return txOrDb
    .select({
      membershipId: membership.id,
      userId: membership.userId,
      userName: user.name,
      userEmail: user.email,
      role: membership.role,
      joinedAt: membership.joinedAt,
    })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.companyId, companyId))
    .orderBy(...oldestJoinedFirst);
}

export async function findCurrentCompanyMembers(
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<MemberRow[]> {
  const callerIsMember = txOrDb
    .select({ one: sql`1` })
    .from(membership)
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)));
  return txOrDb
    .select({
      membershipId: membership.id,
      userId: membership.userId,
      userName: user.name,
      userEmail: user.email,
      role: membership.role,
      joinedAt: membership.joinedAt,
    })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(and(eq(membership.companyId, companyId), exists(callerIsMember)))
    .orderBy(...oldestJoinedFirst);
}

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

export async function findMembership(
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<MembershipRow | undefined> {
  return txOrDb
    .select()
    .from(membership)
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function lockMembershipForShare(
  tx: DbTx,
  userId: string,
  companyId: string,
): Promise<{ role: Role } | undefined> {
  return tx
    .select({ role: membership.role })
    .from(membership)
    .innerJoin(company, activeCompanyOfMembership)
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)))
    .limit(1)
    .for("share")
    .then((rows) => rows.at(0));
}

export async function insertMembership(
  params: { id: string; userId: string; companyId: string; role: Role },
  txOrDb: DbOrTx = db,
): Promise<MembershipRow> {
  return txOrDb
    .insert(membership)
    .values({
      id: params.id,
      userId: params.userId,
      companyId: params.companyId,
      role: params.role,
    })
    .returning()
    .then((rows) => {
      const row = rows.at(0);
      if (!row) {
        throw new Error("membership INSERT returned no row");
      }
      return row;
    });
}

export async function updateMembershipRole(
  userId: string,
  companyId: string,
  role: Role,
  txOrDb: DbOrTx = db,
): Promise<MembershipRow | undefined> {
  return txOrDb
    .update(membership)
    .set({ role })
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)))
    .returning()
    .then((rows) => rows.at(0));
}

export async function deleteMembership(
  userId: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<MembershipRow | undefined> {
  return txOrDb
    .delete(membership)
    .where(and(eq(membership.userId, userId), eq(membership.companyId, companyId)))
    .returning()
    .then((rows) => rows.at(0));
}

export async function countOwnerMemberships(tx: DbTx, companyId: string): Promise<number> {
  const rows = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(membership)
    .where(and(eq(membership.companyId, companyId), eq(membership.role, "OWNER")));
  return rows.at(0)?.count ?? 0;
}

export async function findCompaniesBlockingUserDeletion(
  userId: string,
  tx: DbTx,
): Promise<{ companyId: string }[]> {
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
