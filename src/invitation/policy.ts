import type { UnacceptableReason } from "@/db/repositories/audit-log";
import type { InvitationRow } from "@/db/repositories/invitation";

export const isAcceptableAt = (row: InvitationRow, nowMillis: number): boolean =>
  row.status === "PENDING" && row.expiresAt.getTime() > nowMillis;

const REASON_BY_STATUS = {
  ACCEPTED: "double_accept",
  REVOKED: "revoked",
  PENDING: "expired",
} as const satisfies Record<InvitationRow["status"], UnacceptableReason>;

export const unacceptableReasonOf = (row: InvitationRow | undefined): UnacceptableReason =>
  row === undefined ? "revoked" : REASON_BY_STATUS[row.status];
