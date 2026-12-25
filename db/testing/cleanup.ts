import { eq, inArray } from "drizzle-orm";
import { db } from "../client";
import { auditLog, company, invitation, user } from "../schema";

export const deleteUsersByIds = async (userIds: string[]) => {
  await db.delete(user).where(inArray(user.id, userIds));
};

export const deleteAuditByUserIds = async (userIds: string[]) => {
  await db.delete(auditLog).where(inArray(auditLog.userId, userIds));
};

export const deleteCompaniesByNames = async (names: string[]) => {
  await db.delete(company).where(inArray(company.name, names));
};

export const deleteInvitationByToken = async (token: string) => {
  await db.delete(invitation).where(eq(invitation.token, token));
};
