import { and, asc, eq, exists, gt, ne, or, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../client";
import { INVITATION_STATUS_TIMESTAMPS } from "../enums";
import { type InvitationStatus, invitation, membership, type Role } from "../schema";
import { type DbOrTx, type DbTx, firstRow, insertedRow } from "../transaction";
import type { LockedCompany } from "./company";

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

export const findInvitationByToken = async (token: string) =>
  db.select().from(invitation).where(eq(invitation.token, token)).limit(1).then(firstRow);

export const findInvitationIn = async (tx: DbTx, id: string) =>
  tx.select().from(invitation).where(eq(invitation.id, id)).limit(1).then(firstRow);

const ownerMembershipOfInviter = (connection: DbOrTx) =>
  connection
    .select({ one: sql`1` })
    .from(membership)
    .where(
      and(
        eq(membership.userId, invitation.invitedByUserId),
        eq(membership.companyId, invitation.companyId),
        eq(membership.role, "OWNER"),
      ),
    );

const activePendingInvitation = async (
  connection: DbOrTx,
  companyId: string,
  email: string,
  now: Date,
) =>
  connection
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.companyId, companyId),
        sql`lower(${invitation.email}) = lower(${email})`,
        acceptableAt(now),
        or(ne(invitation.role, "OWNER"), exists(ownerMembershipOfInviter(connection))),
      ),
    )
    .limit(1)
    .then(firstRow);

export const findActivePendingInvitation = async (companyId: string, email: string, now: Date) =>
  activePendingInvitation(db, companyId, email, now);

export const listPendingInvitations = async (companyId: string, now: Date) =>
  db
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
  locked: LockedCompany,
  now: Date,
  params: {
    id: string;
    email: string;
    role: Role;
    token: string;
    expiresAt: Date;
    invitedByUserId: string;
  },
) => {
  const { tx } = locked;
  const companyId = locked.row.id;
  const superseded = await revokePendingInvitationsOfOtherRoles(tx, now, { ...params, companyId });
  const existing = await activePendingInvitation(tx, companyId, params.email, now);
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
    .values({ ...params, companyId, status: "PENDING" })
    .returning()
    .then((rows) => insertedRow(rows, "invitation"));
  return { invitation: inserted, reused: false, superseded };
};

export const markInvitationAccepted = async (tx: DbTx, id: string, now: Date) =>
  tx
    .update(invitation)
    .set(invitationStatusColumns("ACCEPTED", now))
    .where(and(eq(invitation.id, id), acceptableAt(now)))
    .returning()
    .then(firstRow);

export const markInvitationRevoked = async (locked: LockedCompany, id: string) =>
  locked.tx
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.id, id), eq(invitation.companyId, locked.row.id), pendingStatus))
    .returning()
    .then(firstRow);

export const revokePendingInvitationsOfCompany = async (locked: LockedCompany) =>
  locked.tx
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.companyId, locked.row.id), pendingStatus))
    .returning();
