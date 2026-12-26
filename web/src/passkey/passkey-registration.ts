import type { Unauthorized } from "@core/failures";
import { Data, Effect } from "effect";

import type { DeclaredFailure, SpaHttpClient, TransportFailure } from "../shared/spa-http-client";
import {
  createPasskey,
  PasskeyCreation,
  type PasskeyCreationFailed,
  signalUnknownPasskey,
} from "./webauthn";

export type PasskeyApi = SpaHttpClient["Service"]["passkey"];

export type PasskeyFailure = DeclaredFailure<"passkey", keyof PasskeyApi | "register" | "delete">;

type SaveFailure = DeclaredFailure<"passkey", "register"> | TransportFailure | Unauthorized;

type CreatedPasskey = Parameters<typeof PasskeyCreation.Created>[0]["response"];

type PasskeyRegistration = Data.TaggedEnum<{
  Registered: {};
  Cancelled: {};
}>;
export const PasskeyRegistration = Data.taggedEnum<PasskeyRegistration>();

const REFUSED_AFTER_CHECKING_SAVED = ["PasskeyRejected", "PasskeyLimitReached"] as const;

export const registerPasskey = (
  passkeyApi: PasskeyApi,
  save: (response: CreatedPasskey) => Effect.Effect<unknown, SaveFailure>,
): Effect.Effect<
  PasskeyRegistration,
  Effect.Error<ReturnType<PasskeyApi["registrationOptions"]>> | SaveFailure | PasskeyCreationFailed
> =>
  Effect.gen(function* () {
    const options = yield* passkeyApi.registrationOptions();
    return yield* PasskeyCreation.$match(yield* createPasskey(options), {
      Created: ({ response }) =>
        save(response).pipe(
          Effect.tapErrorTag(REFUSED_AFTER_CHECKING_SAVED, () =>
            signalUnknownPasskey(options, response),
          ),
          Effect.as(PasskeyRegistration.Registered()),
        ),
      Cancelled: () => Effect.succeed(PasskeyRegistration.Cancelled()),
    });
  }).pipe(Effect.uninterruptible);
