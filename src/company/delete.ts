import { Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import { deleteAccountIfOrphaned } from "../account/orphan";
import { appendAuditInTx, invitationRevokedEntry, membershipRemovedEntry } from "../audit/append";
import { CompanyRepo, InvitationRepo } from "../repositories";
import { applyCompanyRemoval } from "../membership/apply-change";
import { Forbidden } from "../failures";
import { requireMembershipOf, type VerifiedMember } from "../membership/guard";
import { Transaction } from "../transaction";
import { isActiveCompany } from "./policy";

export const deleteCompany = Effect.fnUntraced(function* (member: VerifiedMember<"OWNER">) {
  const actorUserId = member.actor.id;
  const { companyId } = member;
  const companies = yield* CompanyRepo;
  const invitations = yield* InvitationRepo;
  const tx = yield* Transaction;

  const deletedUserIds = yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const locked = yield* companies.lockCompanyById(t, companyId);
      if (!locked) return yield* new Forbidden();
      if (!isActiveCompany(locked.row)) return [];

      yield* requireMembershipOf(member.actor, locked, "OWNER");

      const revokedInvitations = yield* invitations.revokePendingInvitationsOfCompany(locked);
      yield* appendAuditInTx(
        t,
        ...revokedInvitations.map((inv) =>
          invitationRevokedEntry(actorUserId, { invitationId: inv.id, companyId }),
        ),
      );

      const removed = yield* applyCompanyRemoval(locked);
      yield* appendAuditInTx(
        t,
        ...removed.map((m) =>
          membershipRemovedEntry(actorUserId, { companyId, userId: m.userId, role: m.role }),
        ),
      );

      const deletedOrphanIds = yield* Effect.filter(
        [...new Set(removed.map((m) => m.userId))].sort(),
        (userId) =>
          deleteAccountIfOrphaned(userId, t, "company-delete").pipe(
            Effect.map((removal) => removal === "deleted"),
          ),
      );

      yield* companies.softDeleteCompany(locked);
      yield* appendAuditInTx(t, {
        eventType: "company_deleted",
        userId: actorUserId,
        payload: {
          company_id: companyId,
          name_at_deletion: locked.row.name,
          deleted_by_user_id: actorUserId,
        },
      });

      return deletedOrphanIds;
    }),
  );
  return { actorDeleted: deletedUserIds.includes(actorUserId) };
});
