import { Effect } from "effect";
import { Command, UiSchema } from "effect/ui";

import { AuthClient } from "../shared/auth-client";
import { transportOutcomeTexts } from "../shared/failure-message";
import { messageOnFailure, UndistinguishedFailure } from "../shared/spa-contract-failure";

export const SignOutOutcome = UiSchema.TaggedEnum({
  SignedOut: {},
  Failed: { failure: UndistinguishedFailure },
});

export const SIGN_OUT_FAILURE_TEXTS = transportOutcomeTexts(
  "ログアウトに失敗しました。しばらくしてから再度お試しください。",
);

export class SignOut extends Command.Service<SignOut>()("auth/SignOut", {
  success: SignOutOutcome,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AuthClient,
      (auth) => () =>
        auth.signOut.pipe(
          Effect.as(SignOutOutcome.SignedOut()),
          messageOnFailure({
            failure: UndistinguishedFailure,
            toMessage: (failure) => SignOutOutcome.Failed({ failure }),
          }),
        ),
    ),
  );
}
