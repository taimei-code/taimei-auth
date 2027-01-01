import { and, asc, eq, inArray, like, type SQL } from "drizzle-orm";
import { db } from "../client";
import { acceptableAt } from "../repositories/invitation";
import {
  account,
  auditLog,
  company,
  invitation,
  membership,
  mfaRecoveryCode,
  mfaTotp,
  session,
  user,
} from "../schema";

export const membershipOf = (userId: string, companyId: string) =>
  and(eq(membership.userId, userId), eq(membership.companyId, companyId));

const invitationOf = (companyId: string, email: string) =>
  and(eq(invitation.companyId, companyId), eq(invitation.email, email));

const userIdsWhere = (where: SQL) =>
  db.query.user
    .findMany({ columns: { id: true }, where })
    .then((rows) => rows.map((row) => row.id));

export const readUser = (id: string) => db.query.user.findFirst({ where: eq(user.id, id) });

export const readCompany = (id: string) =>
  db.query.company.findFirst({ where: eq(company.id, id) });

export const readMembership = (userId: string, companyId: string) =>
  db.query.membership.findFirst({ where: membershipOf(userId, companyId) });

export const readMemberships = (userId: string) =>
  db.query.membership.findMany({ where: eq(membership.userId, userId) });

export const readMembershipsOfCompany = (companyId: string) =>
  db.query.membership.findMany({ where: eq(membership.companyId, companyId) });

export const countMemberships = (companyId: string) =>
  db.$count(membership, eq(membership.companyId, companyId));

export const countAccounts = (userId: string) => db.$count(account, eq(account.userId, userId));

export const readSessions = (userId: string) =>
  db.query.session.findMany({ where: eq(session.userId, userId) });

export const readInvitation = (id: string) =>
  db.query.invitation.findFirst({ where: eq(invitation.id, id) });

export const readInvitationByToken = (token: string) =>
  db.query.invitation.findFirst({ where: eq(invitation.token, token) });

export const readInvitationsByEmail = (companyId: string, email: string) =>
  db.query.invitation.findMany({ where: invitationOf(companyId, email) });

export const readPendingInvitation = (companyId: string, email: string, now: Date = new Date()) =>
  db.query.invitation.findFirst({ where: and(invitationOf(companyId, email), acceptableAt(now)) });

export const readAuditRows = (userId: string, eventType: string) =>
  db.query.auditLog.findMany({
    where: and(eq(auditLog.userId, userId), eq(auditLog.eventType, eventType)),
    orderBy: asc(auditLog.createdAt),
  });

export const readMfaTotp = (userId: string) =>
  db.query.mfaTotp.findFirst({ where: eq(mfaTotp.userId, userId) });

export const readRecoveryCodes = (userId: string) =>
  db.query.mfaRecoveryCode.findMany({ where: eq(mfaRecoveryCode.userId, userId) });

export const readUserIdsByEmails = (emails: string[]) => userIdsWhere(inArray(user.email, emails));

export const readUserIdsByEmailPrefix = (prefix: string) =>
  userIdsWhere(like(user.email, `${prefix}%`));

export const readCompanyIdsByName = (name: string) =>
  db.query.company
    .findMany({ columns: { id: true }, where: eq(company.name, name) })
    .then((rows) => rows.map((row) => row.id));
