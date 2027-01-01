import { Effect, Option } from "effect";
import { Component } from "effect/ui";

import { AuthClient } from "../shared/auth-client";
import { LeftPageSignal } from "../shared/left-page-signal";
import { UnannouncedSpaRequests } from "../shared/spa-http-client";
import { OwnAccountDeletedSignal } from "./own-account-deleted-signal";

type Removed = Readonly<{ accountDeleted: boolean }>;

export const announcedChanges = Effect.gen(function* () {
  const requests = yield* UnannouncedSpaRequests;
  const auth = yield* AuthClient;
  const accountDeleted = yield* OwnAccountDeletedSignal;
  const leftPage = yield* LeftPageSignal;
  const changingCompany = <A, E, R>(request: Effect.Effect<A, E, R>) =>
    leftPage.raisedIfPageLeft(request, () => Option.some("CompanyChanged"));
  const removingOwn = <A extends Removed, E, R, M>(
    request: Effect.Effect<A, E, R>,
    whenAccountRemains: M,
  ) =>
    Effect.map(
      leftPage.raisedIfPageLeft(
        accountDeleted.raisedAfter(request, (answer) => answer.accountDeleted),
        ({ accountDeleted }) => (accountDeleted ? Option.none() : Option.some("CompanyChanged")),
      ),
      ({ accountDeleted }) => (accountDeleted ? Component.noop : whenAccountRemains),
    );
  return {
    company: {
      add: (args: Parameters<typeof requests.company.add<"decoded-only">>[0]) =>
        changingCompany(requests.company.add(args)),
      update: (args: Parameters<typeof requests.company.update<"decoded-only">>[0]) =>
        changingCompany(requests.company.update(args)),
      delete: <M>(
        args: Parameters<typeof requests.company.delete<"decoded-only">>[0],
        whenAccountRemains: M,
      ) => removingOwn(requests.company.delete(args), whenAccountRemains),
    },
    membership: {
      transferOwnership: (
        args: Parameters<typeof requests.membership.transferOwnership<"decoded-only">>[0],
      ) => changingCompany(requests.membership.transferOwnership(args)),
      removeOwn: <M>(
        args: Parameters<typeof requests.membership.remove<"decoded-only">>[0],
        whenAccountRemains: M,
      ) => removingOwn(requests.membership.remove(args), whenAccountRemains),
      removeOther: <M>(
        args: Parameters<typeof requests.membership.remove<"decoded-only">>[0],
        whenRemoved: (isAccountDeleted: boolean) => M,
      ) =>
        Effect.map(requests.membership.remove(args), ({ accountDeleted }) =>
          whenRemoved(accountDeleted),
        ),
    },
    account: {
      deleteAccount: () =>
        accountDeleted.raisedAfter(
          Effect.andThen(requests.account.deleteAccount(), Effect.ignore(auth.signOut)),
          () => true,
        ),
    },
  };
});
