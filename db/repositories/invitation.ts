import { and, asc, eq, getTableColumns, gt, ne, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../client";
import { INVITATION_STATUS_TIMESTAMPS } from "../enums";
import { type InvitationStatus, invitation, membership, type Role } from "../schema";
import { type DbTx, firstRow, insertedRow } from "../transaction";
import type { LockedActiveCompany, LockedCompany } from "./company";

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

const invitedFirst = [asc(invitation.createdAt), asc(invitation.id)] as const;

export const acceptableAt = (now: Date): SQL | undefined =>
  and(pendingStatus, gt(invitation.expiresAt, now));

export type InvitationRow = typeof invitation.$inferSelect;
export type { Role };

export const findInvitationByToken = async (token: string) =>
  db.select().from(invitation).where(eq(invitation.token, token)).limit(1).then(firstRow);

export const findInvitationIn = async (tx: DbTx, id: string) =>
  tx.select().from(invitation).where(eq(invitation.id, id)).limit(1).then(firstRow);

export const listPendingInvitations = async (companyId: string, now: Date) =>
  db
    .select()
    .from(invitation)
    .where(and(eq(invitation.companyId, companyId), acceptableAt(now)))
    .orderBy(...invitedFirst);

export type Invitee = { readonly email: string; readonly role: Role };

const pendingTo = (locked: LockedCompany, email: string, now: Date) =>
  and(
    eq(invitation.companyId, locked.row.id),
    sql`lower(${invitation.email}) = lower(${email})`,
    acceptableAt(now),
  );

export const listPendingInvitationsToInvitee = async (
  locked: LockedCompany,
  { email, role }: Invitee,
  now: Date,
) =>
  locked.tx
    .select({ invitation: getTableColumns(invitation), inviterRole: membership.role })
    .from(invitation)
    .leftJoin(
      membership,
      and(
        eq(membership.userId, invitation.invitedByUserId),
        eq(membership.companyId, invitation.companyId),
      ),
    )
    .where(and(pendingTo(locked, email, now), eq(invitation.role, role)))
    .orderBy(...invitedFirst);

export const revokePendingInvitationsOfOtherRoles = async (
  locked: LockedCompany,
  { email, role }: Invitee,
  now: Date,
) =>
  locked.tx
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", now))
    .where(and(pendingTo(locked, email, now), ne(invitation.role, role)))
    .returning({ id: invitation.id });

export const extendInvitation = async (
  locked: LockedCompany,
  id: string,
  expiresAt: Date,
  now: Date,
) =>
  locked.tx
    .update(invitation)
    .set({ expiresAt })
    .where(and(eq(invitation.id, id), eq(invitation.companyId, locked.row.id), acceptableAt(now)))
    .returning()
    .then(firstRow);

export const insertInvitation = async (
  locked: LockedActiveCompany,
  params: Invitee & {
    readonly id: string;
    readonly token: string;
    readonly expiresAt: Date;
    readonly invitedByUserId: string;
  },
) =>
  locked.tx
    .insert(invitation)
    .values({ ...params, companyId: locked.row.id, status: "PENDING" })
    .returning()
    .then((rows) => insertedRow(rows, "invitation"));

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
