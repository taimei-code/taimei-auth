import { Clock, Effect } from "effect";
import type { InvitationRow } from "@/db/repositories/invitation";
import type { Role } from "@/db/repositories/membership";
import type { DbTx } from "@/db/transaction";
import type { Actor } from "../account/actor-contract";
import { Forbidden, InvalidArgument, NotFound, Unauthorized } from "../failures";
import { EmailMismatch, ExpiredOrUsed } from "../invitation/errors";
import { isAcceptableAt } from "../invitation/policy";
import { AlreadyOwner } from "./errors";
import { InvitationRepo, MembershipRepo } from "../repositories";
import { captureCause } from "../sentry";
import { checkSession } from "../session-check";
import type { RedirectTarget } from "../sign-in-params";
import {
  canAttemptRemoval,
  canChangeRole,
  canInviteRole,
  canRemoveTarget,
  isAtLeast,
} from "./policy";
import type { RoleAtLeast } from "./policy";

declare const checkedByGuard: unique symbol;
export type Verified<T> = T & { readonly [checkedByGuard]: T };
const verified = <T>(value: T): Verified<T> =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Verified の印は guard の検査を通した値にだけ付ける
  value as Verified<T>;

const failClosedAsUnauthorized = (failure: { readonly cause: unknown }) =>
  captureCause({ tags: { component: "membership-guard" } })(failure).pipe(
    Effect.andThen(new Unauthorized()),
  );

export const requireActor = Effect.fnUntraced(
  function* (headers: Headers) {
    const status = yield* checkSession(headers);
    if (status._tag !== "Active") return yield* new Unauthorized();
    const { id, email, lastUsedCompanyId } = status.user;
    const { session } = status.session;
    return {
      actor: { id, email, lastUsedCompanyId } satisfies Actor,
      session: { id: session.id, issuedAt: session.createdAt },
    };
  },
  Effect.catchTag(["AuthApiError", "DbError"], failClosedAsUnauthorized),
);

const membershipOf = (userId: string, companyId: string, tx?: DbTx) =>
  MembershipRepo.use((repo) => repo.findMembership(userId, companyId, tx));

type Scope = { readonly actor: Actor; readonly companyId: string };
export type VerifiedMember<R extends Role = "MEMBER"> = Verified<
  Scope & { readonly role: RoleAtLeast<R> }
>;

export const requireMembershipOf = Effect.fnUntraced(function* <R extends Role>(
  actor: Actor,
  companyId: string,
  minRole: R,
  tx?: DbTx,
) {
  const role = (yield* membershipOf(actor.id, companyId, tx))?.role;
  if (role === undefined || !isAtLeast(role, minRole)) return yield* new Forbidden();
  return verified({ actor, companyId, role }) as VerifiedMember<R>;
});

const requireTarget = Effect.fnUntraced(function* (userId: string, companyId: string, tx?: DbTx) {
  const membership = yield* membershipOf(userId, companyId, tx);
  if (!membership) return yield* new NotFound();
  return membership.role;
});

export type RoleChangeGrant = Verified<
  Scope & { readonly targetUserId: string; readonly targetRole: Role; readonly nextRole: Role }
>;
export const requireRoleChange = Effect.fnUntraced(function* (
  opts: Scope & { targetUserId: string; nextRole: Role },
  tx?: DbTx,
) {
  const { role } = yield* requireMembershipOf(opts.actor, opts.companyId, "ADMIN", tx);
  const targetRole = yield* requireTarget(opts.targetUserId, opts.companyId, tx);
  if (!canChangeRole(role, targetRole, opts.nextRole)) return yield* new Forbidden();
  return verified({ ...opts, targetRole }) satisfies RoleChangeGrant;
});

export type RemovalGrant = Verified<
  Scope & { readonly targetUserId: string; readonly targetRole: Role }
>;
export const requireRemoval = Effect.fnUntraced(function* (
  opts: Scope & { targetUserId: string },
  tx?: DbTx,
) {
  const { role } = yield* requireMembershipOf(opts.actor, opts.companyId, "MEMBER", tx);
  const isSelf = opts.actor.id === opts.targetUserId;
  if (!canAttemptRemoval(role, isSelf)) return yield* new Forbidden();
  const targetRole = yield* requireTarget(opts.targetUserId, opts.companyId, tx);
  if (!canRemoveTarget(role, isSelf, targetRole)) return yield* new Forbidden();
  return verified({ ...opts, targetRole }) satisfies RemovalGrant;
});

export type OwnershipTransferGrant = Verified<Scope & { readonly toUserId: string }>;
export const requireTransferOwnership = Effect.fnUntraced(function* (
  opts: Scope & { toUserId: string },
  tx?: DbTx,
) {
  if (opts.toUserId === opts.actor.id) return yield* new InvalidArgument({});
  yield* requireMembershipOf(opts.actor, opts.companyId, "OWNER", tx);
  const targetRole = yield* requireTarget(opts.toUserId, opts.companyId, tx);
  if (targetRole === "OWNER") return yield* new AlreadyOwner();
  return verified(opts) satisfies OwnershipTransferGrant;
});

export type InviteGrant = Verified<
  Scope & {
    readonly email: string;
    readonly role: Role;
    readonly redirectTarget: RedirectTarget | undefined;
  }
>;
export const requireInvite = Effect.fnUntraced(function* (
  opts: Scope & { body: { email: string; role: Role; redirect_target?: RedirectTarget } },
) {
  const { actor, companyId, body } = opts;
  const member = yield* requireMembershipOf(actor, companyId, "ADMIN");
  if (!canInviteRole(member.role, body.role)) return yield* new Forbidden();
  const { email, role, redirect_target: redirectTarget } = body;
  return verified({ actor, companyId, email, role, redirectTarget }) satisfies InviteGrant;
});

export type AcceptGrant = Verified<{
  readonly mode: "proceed";
  readonly actor: Actor;
  readonly invitation: InvitationRow;
}>;
type Reused = { readonly mode: "reused"; readonly companyId: string };
export const requireInvitationAccept = Effect.fnUntraced(function* (opts: {
  actor: Actor;
  token: string;
}) {
  const { actor, token } = opts;
  const invitation = yield* InvitationRepo.use((repo) => repo.findInvitationByToken(token));
  if (!invitation) return yield* new NotFound();
  if (invitation.email.toLowerCase() !== actor.email.toLowerCase())
    return yield* new EmailMismatch();
  const { companyId } = invitation;
  if (yield* membershipOf(actor.id, companyId))
    return { mode: "reused", companyId } satisfies Reused;
  if (!isAcceptableAt(invitation, yield* Clock.currentTimeMillis))
    return yield* new ExpiredOrUsed();
  return verified({ mode: "proceed" as const, actor, invitation }) satisfies AcceptGrant;
});
