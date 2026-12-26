import { Effect, Option, Result } from "effect";

import { LeftPageSignal } from "../shared/left-page-signal";
import { SecurityChangesInFlight } from "../shared/security-changes-in-flight";
import { SpaHttpClient, UnannouncedSpaRequests } from "../shared/spa-http-client";
import { PasskeyRegistration, registerPasskey } from "./passkey-registration";

const leftPageOutcomeOf = PasskeyRegistration.$match({
  Registered: () => Option.some("PasskeyRegistered" as const),
  Cancelled: () => Option.none(),
});

export const passkeyChanges = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  const { passkey } = yield* UnannouncedSpaRequests;
  const leftPage = yield* LeftPageSignal;
  const inFlight = yield* SecurityChangesInFlight;
  return {
    register: leftPage
      .raisedIfPageLeft(
        Effect.result(
          registerPasskey(client.passkey, (response) =>
            inFlight.during(passkey.register({ payload: response })),
          ),
        ),
        (result) =>
          Result.isSuccess(result)
            ? leftPageOutcomeOf(result.success)
            : Option.some("PasskeyRegistrationFailed"),
      )
      .pipe(Effect.flatMap(Effect.fromResult)),
    delete: (args: Parameters<typeof passkey.delete<"decoded-only">>[0]) =>
      inFlight.during(passkey.delete(args)),
  };
});
