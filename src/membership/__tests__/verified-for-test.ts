import { Effect, Layer } from "effect";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { Role } from "@/db/repositories/membership";
import type { Actor } from "../../account/actor-contract";
import type { InvitationRepo, MembershipRepo } from "../../repositories";
import type { RedirectTarget } from "../../sign-in-params";
import {
  type AcceptGrant,
  requireInvitationAccept,
  requireInvite,
  requireMembershipOf,
  requireRemoval,
  requireRoleChange,
  requireTransferOwnership,
} from "../guard";
import { invitationRepoLayer, type Membership, membershipRepoLayer } from "./test-layers";

const actorOf = (id: string, email = `${id}@example.com`): Actor => ({
  id,
  email,
  lastUsedCompanyId: null,
});

const passed = <A, E>(
  guard: Effect.Effect<A, E, MembershipRepo | InvitationRepo>,
  rows: Membership[],
  invitations: InvitationRow[] = [],
) =>
  Effect.runSync(
    Effect.provide(guard, Layer.merge(membershipRepoLayer(rows), invitationRepoLayer(invitations))),
  );

export const memberForTest = <R extends Role>(actorUserId: string, companyId: string, role: R) =>
  passed(requireMembershipOf(actorOf(actorUserId), companyId, role), [
    { userId: actorUserId, companyId, role },
  ]);

export const inviteGrantForTest = (p: {
  actorUserId: string;
  companyId: string;
  email: string;
  role: Role;
  redirectTarget?: RedirectTarget;
}) =>
  passed(
    requireInvite({
      actor: actorOf(p.actorUserId),
      companyId: p.companyId,
      body: { email: p.email, role: p.role, redirect_target: p.redirectTarget },
    }),
    [{ userId: p.actorUserId, companyId: p.companyId, role: "OWNER" }],
  );

export const roleChangeGrantForTest = (p: {
  actorUserId: string;
  targetUserId: string;
  companyId: string;
  beforeRole: Role;
  nextRole: Role;
}) =>
  passed(requireRoleChange({ ...p, actor: actorOf(p.actorUserId) }), [
    { userId: p.actorUserId, companyId: p.companyId, role: "OWNER" },
    { userId: p.targetUserId, companyId: p.companyId, role: p.beforeRole },
  ]);

export const removalGrantForTest = (p: {
  actorUserId: string;
  targetUserId: string;
  companyId: string;
  targetRole: Role;
}) =>
  passed(requireRemoval({ ...p, actor: actorOf(p.actorUserId) }), [
    { userId: p.targetUserId, companyId: p.companyId, role: p.targetRole },
    { userId: p.actorUserId, companyId: p.companyId, role: "OWNER" },
  ]);

export const transferGrantForTest = (p: {
  actorUserId: string;
  toUserId: string;
  companyId: string;
}) =>
  passed(requireTransferOwnership({ ...p, actor: actorOf(p.actorUserId) }), [
    { userId: p.actorUserId, companyId: p.companyId, role: "OWNER" },
    { userId: p.toUserId, companyId: p.companyId, role: "ADMIN" },
  ]);

export const acceptGrantForTest = (p: {
  actor: { id: string; email: string };
  invitation: InvitationRow;
}): AcceptGrant => {
  const asIssued: InvitationRow = {
    ...p.invitation,
    status: "PENDING",
    expiresAt: new Date(Date.now() + 60_000),
  };
  const grant = passed(
    requireInvitationAccept({
      actor: actorOf(p.actor.id, p.actor.email),
      token: p.invitation.token,
    }),
    [],
    [asIssued],
  );
  if (grant.mode !== "proceed") throw new Error("招待の受諾の入口が、受諾に進まなかった");
  return { ...grant, invitation: p.invitation };
};

export const invitationRowOf = (over: Partial<InvitationRow> = {}): InvitationRow => ({
  id: "inv1",
  token: "tok",
  email: "u1@example.com",
  companyId: "c1",
  role: "MEMBER",
  invitedByUserId: "owner",
  status: "PENDING",
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null,
  revokedAt: null,
  acceptedAt: null,
  createdAt: new Date(),
  ...over,
});
