import { Effect } from "effect";
import type { DbTx } from "@/db/transaction";
import { appendAuditInTx } from "../audit/append";
import { AuthApi } from "../auth-service";
import { orNotFound } from "../failures";
import { LastOwner } from "../membership/errors";
import { CompanyRepo, MembershipRepo, UserRepo } from "../repositories";
import { captureCause } from "../sentry";
import { afterCommit, Transaction } from "../transaction";

export type AccountDeletionFlow = "account-delete" | "company-delete" | "member-remove" | "sweep";

const deleteSessionsOf = (userId: string, flow: AccountDeletionFlow) =>
  AuthApi.use((authApi) => authApi.deleteUserSessions(userId)).pipe(
    Effect.catchTag(
      "AuthApiError",
      captureCause({ tags: { component: "deleteAccount", flow }, extra: { userId } }),
    ),
  );

export const deleteAccount = Effect.fnUntraced(function* (
  userId: string,
  tx: DbTx,
  flow: AccountDeletionFlow,
) {
  const users = yield* UserRepo;
  yield* users.deleteUser(userId, tx).pipe(orNotFound);
  yield* appendAuditInTx(tx, { eventType: "account_delete", userId, payload: {} });
  yield* afterCommit(deleteSessionsOf(userId, flow));
});

export const deleteAccountUnlessLastOwner = Effect.fnUntraced(function* (userId: string) {
  const companies = yield* CompanyRepo;
  const memberships = yield* MembershipRepo;
  const tx = yield* Transaction;
  yield* tx.run(
    Effect.fnUntraced(function* (t: DbTx) {
      yield* memberships.lockMembershipChangesOfUser(t, userId);
      yield* companies.lockCompaniesOfUser(t, userId);
      if ((yield* memberships.findCompaniesBlockingUserDeletion(userId, t)).length > 0)
        return yield* new LastOwner();
      yield* deleteAccount(userId, t, "account-delete");
    }),
  );
});
