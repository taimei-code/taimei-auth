import { Data, Effect } from "effect";

import type { DeclaredFailure, SpaHttpClient } from "../shared/spa-http-client";
import {
  createPasskey,
  PasskeyCreation,
  type PasskeyCreationFailed,
  signalUnknownPasskey,
} from "./webauthn";

export type PasskeyApi = SpaHttpClient["Service"]["passkey"];

export type PasskeyFailure = DeclaredFailure<"passkey", keyof PasskeyApi>;

type ApiFailure<Endpoint extends keyof PasskeyApi> = Effect.Error<ReturnType<PasskeyApi[Endpoint]>>;

type PasskeyRegistration = Data.TaggedEnum<{
  Registered: {};
  Cancelled: {};
}>;
export const PasskeyRegistration = Data.taggedEnum<PasskeyRegistration>();

const REFUSED_BEFORE_SAVING = [
  "PasskeyRejected",
  "PasskeyLimitReached",
  "RateLimited",
  "Unauthorized",
  "ReauthenticationRequired",
] as const;

export const registerPasskey = (
  passkeyApi: PasskeyApi,
): Effect.Effect<
  PasskeyRegistration,
  ApiFailure<"registrationOptions" | "register"> | PasskeyCreationFailed
> =>
  Effect.gen(function* () {
    const options = yield* passkeyApi.registrationOptions();
    return yield* PasskeyCreation.$match(yield* createPasskey(options), {
      Created: ({ response }) =>
        passkeyApi.register({ payload: response }).pipe(
          Effect.tapErrorTag(REFUSED_BEFORE_SAVING, () => signalUnknownPasskey(options, response)),
          Effect.as(PasskeyRegistration.Registered()),
        ),
      Cancelled: () => Effect.succeed(PasskeyRegistration.Cancelled()),
    });
  }).pipe(Effect.uninterruptible);
