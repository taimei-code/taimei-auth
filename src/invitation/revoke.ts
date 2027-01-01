import { Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx, invitationRevokedEntry } from "../audit/append";
import type { VerifiedMember } from "../membership/guard";
import { Transaction } from "../transaction";
import { NotFoundOrNotPending } from "./errors";
import { CompanyRepo, InvitationRepo } from "../repositories";

export const revokeInvitation = Effect.fnUntraced(function* (
  member: VerifiedMember<"ADMIN">,
  invitationId: string,
) {
  const actorUserId = member.actor.id;
  const { companyId } = member;
  const invitations = yield* InvitationRepo;
  const tx = yield* Transaction;

  yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      const locked = yield* CompanyRepo.use((companies) => companies.lockCompanyById(t, companyId));
      if (!locked) return yield* new NotFoundOrNotPending();
      const row = yield* invitations.markInvitationRevoked(locked, invitationId);
      if (!row) return yield* new NotFoundOrNotPending();
      yield* appendAuditInTx(
        t,
        invitationRevokedEntry(actorUserId, { invitationId: row.id, companyId }),
      );
    }),
  );
});
