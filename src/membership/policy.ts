import type { InviterSeen, Role } from "../../db/repositories/membership";

export type { Role } from "../../db/repositories/membership";

const ROLE_LEVEL = { MEMBER: 0, ADMIN: 1, OWNER: 2 } as const;

export type RoleAtLeast<R extends Role> = R extends "OWNER"
  ? "OWNER"
  : R extends "ADMIN"
    ? "ADMIN" | "OWNER"
    : Role;

export function isAtLeast<R extends Role>(role: Role, minRole: R): role is RoleAtLeast<R> {
  return ROLE_LEVEL[role] >= ROLE_LEVEL[minRole];
}

export function canChangeRole(actorRole: Role, beforeRole: Role, nextRole: Role): boolean {
  const touchesOwner = beforeRole === "OWNER" || nextRole === "OWNER";
  return touchesOwner ? actorRole === "OWNER" : true;
}

export function canInviteRole(actorRole: Role, invitedRole: Role): boolean {
  return invitedRole === "OWNER" ? actorRole === "OWNER" : true;
}

export function canAttemptRemoval(actorRole: Role, isSelf: boolean): boolean {
  return isSelf || isAtLeast(actorRole, "ADMIN");
}

export function canRemoveTarget(actorRole: Role, isSelf: boolean, targetRole: Role): boolean {
  return !(targetRole === "OWNER" && !isSelf && actorRole !== "OWNER");
}

type InviterVerdict =
  { readonly _tag: "Accept" } | { readonly _tag: "Reject"; readonly seen: InviterSeen };

const ACCEPT = { _tag: "Accept" } as const;

const verdictOnOwnerInviter = (inviter: { readonly role: Role } | undefined): InviterVerdict => {
  if (inviter === undefined) return { _tag: "Reject", seen: { _tag: "Missing" } };
  return inviter.role === "OWNER"
    ? ACCEPT
    : { _tag: "Reject", seen: { _tag: "Demoted", role: inviter.role } };
};

type InviterCheck =
  | { readonly _tag: "Accept" }
  | { readonly _tag: "NeedsInviter"; readonly judge: typeof verdictOnOwnerInviter };

export const verifyInviter = (invitedRole: Role): InviterCheck =>
  invitedRole === "OWNER" ? { _tag: "NeedsInviter", judge: verdictOnOwnerInviter } : ACCEPT;
