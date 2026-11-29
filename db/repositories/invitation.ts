import { and, eq, gt, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { db } from "../client";
import { INVITATION_STATUS_TIMESTAMPS } from "../enums";
import { type InvitationStatus, invitation, type Role } from "../schema";
import type { DbOrTx } from "../transaction";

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

export async function findInvitationByToken(
  token: string,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow | undefined> {
  return txOrDb
    .select()
    .from(invitation)
    .where(eq(invitation.token, token))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function findInvitationById(
  id: string,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow | undefined> {
  return txOrDb
    .select()
    .from(invitation)
    .where(eq(invitation.id, id))
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function findActivePendingInvitation(
  companyId: string,
  email: string,
  now: Date,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow | undefined> {
  return txOrDb
    .select()
    .from(invitation)
    .where(
      and(
        eq(invitation.companyId, companyId),
        sql`lower(${invitation.email}) = lower(${email})`,
        acceptableAt(now),
      ),
    )
    .limit(1)
    .then((rows) => rows.at(0));
}

export async function listPendingInvitations(
  companyId: string,
  now: Date,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow[]> {
  return txOrDb
    .select()
    .from(invitation)
    .where(and(eq(invitation.companyId, companyId), acceptableAt(now)));
}

export async function insertInvitation(
  params: {
    id: string;
    companyId: string;
    email: string;
    role: Role;
    token: string;
    expiresAt: Date;
    invitedByUserId: string;
  },
  txOrDb: DbOrTx = db,
): Promise<InvitationRow> {
  return txOrDb
    .insert(invitation)
    .values({
      id: params.id,
      companyId: params.companyId,
      email: params.email,
      role: params.role,
      token: params.token,
      expiresAt: params.expiresAt,
      status: "PENDING",
      invitedByUserId: params.invitedByUserId,
    })
    .returning()
    .then((rows) => {
      const row = rows.at(0);
      if (!row) throw new Error("invitation INSERT returned no row");
      return row;
    });
}

export async function markInvitationAccepted(
  id: string,
  now: Date,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow | undefined> {
  return txOrDb
    .update(invitation)
    .set(invitationStatusColumns("ACCEPTED", now))
    .where(and(eq(invitation.id, id), acceptableAt(now)))
    .returning()
    .then((rows) => rows.at(0));
}

export async function markInvitationRevoked(
  id: string,
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow | undefined> {
  return txOrDb
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.id, id), eq(invitation.companyId, companyId), pendingStatus))
    .returning()
    .then((rows) => rows.at(0));
}

export async function revokePendingInvitationsOfCompany(
  companyId: string,
  txOrDb: DbOrTx = db,
): Promise<InvitationRow[]> {
  return txOrDb
    .update(invitation)
    .set(invitationStatusColumns("REVOKED", new Date()))
    .where(and(eq(invitation.companyId, companyId), pendingStatus))
    .returning();
}
