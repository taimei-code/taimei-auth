import { Effect } from "effect";
import { Component } from "effect/ui";

import { CompanyChangedSignal } from "./company-changed-signal";
import { OwnAccountDeletedSignal } from "./own-account-deleted-signal";

type Removed = Readonly<{ account_deleted: boolean }>;

export const membershipRemoval = Effect.gen(function* () {
  const accountDeleted = yield* OwnAccountDeletedSignal;
  const companyChanged = yield* CompanyChangedSignal;
  const removing = <A extends Removed, E, R>(request: Effect.Effect<A, E, R>, isOwn: boolean) =>
    companyChanged.raisedIfPageLeft(
      accountDeleted.raisedAfter(request, ({ account_deleted }) => isOwn && account_deleted),
      ({ account_deleted }) => isOwn && !account_deleted,
    );
  return {
    ofOwn: <A extends Removed, E, R, M>(request: Effect.Effect<A, E, R>, whenAccountRemains: M) =>
      Effect.map(removing(request, true), ({ account_deleted }) =>
        account_deleted ? Component.noop : whenAccountRemains,
      ),
    ofOtherMember: <A extends Removed, E, R, M>(
      request: Effect.Effect<A, E, R>,
      whenRemoved: (isAccountDeleted: boolean) => M,
    ) =>
      Effect.map(removing(request, false), ({ account_deleted }) => whenRemoved(account_deleted)),
  };
});
