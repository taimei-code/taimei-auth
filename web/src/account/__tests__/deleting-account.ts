import { Effect, Layer } from "effect";
import { Story } from "effect/ui/testing";

import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { CompanyChangedSignal } from "../company-changed-signal";
import { OwnAccountDeletedSignal } from "../own-account-deleted-signal";
import { AccountDeletionMessage, AccountDeletionNoDeps, DeleteAccount } from "../account-deletion";

export const LAST_OWNER_TEXT =
  "所有者として残っている事業所があります。先に委譲または削除してください。";

export const accountDeletionAnswering = () => {
  const { layer, ...wire } = replyingSpaHttpClient();
  return {
    ...wire,
    layer: Layer.mergeAll(layer, OwnAccountDeletedSignal.layer, CompanyChangedSignal.layer),
  };
};

export const modelsAfterRefusal = Effect.map(Story.make(AccountDeletionNoDeps, {}), (s) => {
  s.send(AccountDeletionMessage.ClickedDeleteAccount())
    .send(AccountDeletionMessage.ClickedConfirmDeletion())
    .resolve(DeleteAccount, AccountDeletionMessage.FailedDeleteAccount({ failure: "LastOwner" }));
  const closing = s.model;
  s.send(AccountDeletionMessage.SettledConfirmationClose());
  return { closing, closed: s.model };
});
