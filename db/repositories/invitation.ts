import { and, eq, exists, gt, ne, or, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { activeCompany } from "../active-company";
import { db } from "../client";
import { INVITATION_STATUS_TIMESTAMPS } from "../enums";
import { company, type InvitationStatus, invitation, membership, type Role } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";

export const generateInvitationId = (): string => `inv_${nanoid(24)}`;

export const generateInvitationToken = (): string => nanoid(32);

export const invitationStatusColumns = (status: InvitationStatus, now: Date) => {
  const stamps = INVITATION_STATUS_TIMESTAMPS[status];
  return {
    status,
    acceptedAt: stamps.acceptedAt ? now : null,
    revokedAt: stamps.revokedAt ? now : null,
    usedAt: stamps.usedAt ? now : null,
  };
};

const pendingStatus = eq(invitation.status, "PENDING");

export const acceptableAt = (now: Date): SQL | undefined =>
  and(pendingStatus, gt(invitation.expiresAt, now));

export type InvitationRow = typeof invitation.$inferSelect;
export type { Role };

export const findInvitationByToken = async (token: string, txOrDb: DbOrTx = db) =>
  txOrDb.select().from(invitation).where(eq(invitation.token, token)).limit(1).then(firstRow);

const ownerMembershipOfInviter = (txOrDb: DbOrTx) =>
  txOrDb
    .select({ one: sql`1` })
    .from(membership)
    .where(
      and(
        eq(membership.userId, invitation.invitedByUserId),
        eq(membership.companyId, invitation.companyId),
        eq(membership.role, "OWNER"),
      ),
    );

export const findActivePendingInvitation = async (
  companyId: string,
  email: string,
  now: Date,
  txOrDb: DbOrTx = db,
) =>
  txOrDb
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.companyId, companyId),
        sql`lower(${invitation.email}) = lower(${email})`,
        acceptableAt(now),
        or(ne(invitation.role, "OWNER"), exists(ownerMembershipOfInviter(txOrDb))),
      ),
    )
    .limit(1)
    .then(firstRow);

export const listPendingInvitations = async (companyId: string, now: Date, txOrDb: DbOrTx = db) =>
  txOrDb
    .select()
    .from(invitation)
    .where(and(eq(invitation.companyId, companyId), acceptableAt(now)));

const lockActiveCompanyForShare = async (tx: DbTx, companyId: string) =>
  tx
    .select({ id: company.id })
    .from(company)
    .where(and(eq(company.id, companyId), activeCompany))
    .for("share")
    .then(firstRow);

export const insertInvitationToActiveCompany = async (
  tx: DbTx,
  params: {
    id: string;
    companyId: string;
    email: string;
    role: Role;
    token: string;
    expiresAt: Date;
    invitedByUserId: string;
  },
) => {
  if (!(await lockActiveCompanyForShare(tx, params.companyId))) return undefined;
  return tx
    .insert(invitation)
    .values({ ...params, status: "PENDING" })
    .returning()
    .then((rows) => insertedRow(rows, "invitation"));
};

export const markInvitationAccepted = async (id: string, now: Date, txOrDb: DbOrTx = db) =>
  txOrDb
    .update(invitation)
    .set(invitationStatusColumns("ACCEPTED", now))
    .where(and(eq(invitation.id, id), acceptableAt(now)))
    .returning()
    .then(firstRow);

export const markInvitationRevoked = async (id: string, companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.id, id), eq(invitation.companyId, companyId), pendingStatus))
    .returning()
    .then(firstRow);

export const revokePendingInvitationsOfCompany = async (companyId: string, txOrDb: DbOrTx = db) =>
  txOrDb
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.companyId, companyId), pendingStatus))
    .returning();
