import { Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import type { Actor } from "../account/actor-contract";
import { UserRepo } from "../account/ports";
import { appendAuditInTx } from "../audit/append";
import { Forbidden } from "../failures";
import { Transaction } from "../transaction";
import { MembershipRepo } from "./ports";

export const activeMembershipsOf = (userId: string) =>
  MembershipRepo.use((repo) => repo.findActiveMembershipsByUserId(userId));

type CurrentCompanyOwner = Pick<Actor, "id" | "lastUsedCompanyId">;

export const currentCompanyOf = Effect.fnUntraced(function* (owner: CurrentCompanyOwner) {
  const companyId = owner.lastUsedCompanyId;
  if (companyId === null) return undefined;
  return yield* MembershipRepo.use((repo) => repo.findCurrentCompanyOfUser(owner.id, companyId));
});

export const currentCompanyMembersOf = Effect.fnUntraced(function* (owner: CurrentCompanyOwner) {
  const companyId = owner.lastUsedCompanyId;
  if (companyId === null) return undefined;
  const members = yield* MembershipRepo.use((repo) =>
    repo.findCurrentCompanyMembers(owner.id, companyId),
  );
  const caller = members.find((m) => m.userId === owner.id);
  return caller ? { current: { companyId, role: caller.role }, members } : undefined;
});

export const currentCompanyIdAmong = (
  actor: Pick<Actor, "lastUsedCompanyId">,
  memberships: readonly { readonly companyId: string }[],
) => memberships.find((m) => m.companyId === actor.lastUsedCompanyId)?.companyId ?? null;

export const switchCurrentCompany = Effect.fnUntraced(function* (target: {
  userId: string;
  companyId: string;
}) {
  const { userId, companyId } = target;
  const memberships = yield* MembershipRepo;
  const users = yield* UserRepo;
  const tx = yield* Transaction;

  yield* tx.run(
    Effect.fnUntraced(function* (t) {
      const targetMembership = yield* memberships.lockMembershipForShare(t, userId, companyId);
      if (!targetMembership) return yield* new Forbidden();
      const current = yield* users.lockCurrentCompanyOf(t, userId);
      const fromCompanyId = current?.lastUsedCompanyId ?? null;
      if (fromCompanyId === companyId) return;
      yield* users.updateUserLastUsedCompany(userId, companyId, t);
      yield* appendAuditInTx(t, {
        eventType: "company_switched",
        userId,
        payload: { from_company_id: fromCompanyId, to_company_id: companyId },
      });
    }),
  );

  return { companyId };
});

export const becomeCurrentOnJoin = (tx: DbTx, userId: string, companyId: string) =>
  UserRepo.use((users) => users.updateUserLastUsedCompany(userId, companyId, tx));

export const reassignCurrentAfterLeaving = (
  tx: DbTx,
  companyId: string,
  userIds: readonly string[],
) => UserRepo.use((users) => users.reassignLastUsedCompanyAfterLeaving(companyId, userIds, tx));
