import { and, asc, eq, exists, gt, ne, or, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../client";
import { INVITATION_STATUS_TIMESTAMPS } from "../enums";
import { type InvitationStatus, invitation, membership, type Role } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";
import { lockActiveCompanyById } from "./company";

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
    .where(and(eq(invitation.companyId, companyId), acceptableAt(now)))
    .orderBy(asc(invitation.createdAt), asc(invitation.id));

const revokePendingInvitationsOfOtherRoles = async (
  tx: DbTx,
  now: Date,
  { companyId, email, role }: { companyId: string; email: string; role: Role },
) =>
  tx
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", now))
    .where(
      and(
        eq(invitation.companyId, companyId),
        sql`lower(${invitation.email}) = lower(${email})`,
        acceptableAt(now),
        ne(invitation.role, role),
      ),
    )
    .returning({ id: invitation.id });

export const findOrInsertPendingInvitation = async (
  tx: DbTx,
  now: Date,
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
  if (!(await lockActiveCompanyById(tx, params.companyId))) return undefined;
  const superseded = await revokePendingInvitationsOfOtherRoles(tx, now, params);
  const existing = await findActivePendingInvitation(params.companyId, params.email, now, tx);
  if (existing) {
    const extended = await tx
      .update(invitation)
      .set({ expiresAt: params.expiresAt })
      .where(and(eq(invitation.id, existing.id), acceptableAt(now)))
      .returning()
      .then(firstRow);
    if (extended) return { invitation: extended, reused: true, superseded };
  }
  const inserted = await tx
    .insert(invitation)
    .values({ ...params, status: "PENDING" })
    .returning()
    .then((rows) => insertedRow(rows, "invitation"));
  return { invitation: inserted, reused: false, superseded };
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
