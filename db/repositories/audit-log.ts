import { randomUUID } from "node:crypto";
import type { AuditedUserAgent } from "../audited-user-agent";
import { db } from "../client";
import { auditLog, type OrgCode, type Role } from "../schema";
import type { DbTx } from "../transaction";
import type { ReauthenticationOperation } from "../enums";
import type { InviterSeen } from "./membership";

export type UnacceptableReason = "double_accept" | "revoked" | "expired";

export type RejectReason = UnacceptableReason | "inviter_not_owner_or_missing";

type Client = { ip: string | null; userAgent: AuditedUserAgent };
type SeenClient = { ip: string; userAgent: AuditedUserAgent };
type PasskeyChange = SeenClient & { passkey_id: string; aaguid: string };
type CompanyValues = { name: string; org_code: OrgCode };
type InCompany = { company_id: string };
type OfInvitation = InCompany & { invitation_id: string };

type AuditPayloads = {
  sign_in: SeenClient & { method: "magic_link" | "github" | "passkey" };
  mfa_enabled: Client;
  mfa_disabled: Client;
  reauthentication_rejected: SeenClient & { operation: ReauthenticationOperation };
  passkey_registered: PasskeyChange;
  passkey_deleted: PasskeyChange;
  account_delete: Record<string, never>;
  company_created: InCompany & CompanyValues & { created_by_user_id: string };
  company_updated: InCompany & { before: CompanyValues; after: CompanyValues };
  company_deleted: InCompany & { name_at_deletion: string; deleted_by_user_id: string };
  invitation_sent: OfInvitation & { invited_email: string; role: Role; invited_by_user_id: string };
  invitation_resent: OfInvitation & { resent_by_user_id: string; expires_at: string };
  invitation_accepted: OfInvitation & { accepted_by_user_id: string; role: Role };
  invitation_revoked: OfInvitation & { revoked_by_user_id: string };
  invitation_accept_rejected: OfInvitation & {
    invited_by_user_id: string | null;
    attempted_role: Role;
    inviter: InviterSeen | null;
    reason: RejectReason;
  };
  membership_removed: InCompany & {
    removed_user_id: string;
    removed_by_user_id: string;
    role_at_removal: Role;
    was_self: boolean;
  };
  role_changed: InCompany & {
    target_user_id: string;
    before_role: Role;
    after_role: Role;
    changed_by_user_id: string;
  };
  ownership_transferred: InCompany & { from_user_id: string; to_user_id: string };
  company_switched: { from_company_id: string | null; to_company_id: string };
};

export type AuditLogEntry = {
  [E in keyof AuditPayloads]: { eventType: E; userId: string; payload: AuditPayloads[E] };
}[keyof AuditPayloads];

const auditRow = (entry: AuditLogEntry) => ({ id: randomUUID(), ...entry });

export async function appendAuditLog(entry: AuditLogEntry): Promise<void> {
  await db.insert(auditLog).values(auditRow(entry));
}

export async function appendAuditLogs(tx: DbTx, entries: AuditLogEntry[]): Promise<void> {
  if (entries.length === 0) return;
  await tx.insert(auditLog).values(entries.map(auditRow));
}
