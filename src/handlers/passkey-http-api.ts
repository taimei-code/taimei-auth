import { Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { CurrentActor } from "../account/actor-contract";
import { deleteOwnedPasskey } from "../passkey/delete-passkey";
import { listOwnedPasskeys } from "../passkey/list-passkeys";
import { issueRegistrationOptions, registerPasskey } from "../passkey/register-passkey";
import { signInWithPasskey } from "../passkey/sign-in-with-passkey";
import { authenticationOptions } from "../passkey/webauthn";
import { SpaApi } from "../spa-contract";
import { dieOnBoundary, forwardSetCookies, headersOf } from "./request-http-api";

export const PasskeyHandlers = HttpApiBuilder.group(SpaApi, "passkey", (handlers) =>
  handlers.handleAll({
    list: Effect.fnUntraced(function* () {
      return yield* listOwnedPasskeys(yield* CurrentActor);
    }, dieOnBoundary),
    registrationOptions: Effect.fnUntraced(function* () {
      return yield* issueRegistrationOptions(yield* CurrentActor);
    }, dieOnBoundary),
    register: Effect.fnUntraced(function* ({ payload, request }) {
      yield* registerPasskey(yield* CurrentActor, payload, headersOf(request));
      return { ok: true as const };
    }, dieOnBoundary),
    delete: Effect.fnUntraced(function* ({ params, request }) {
      yield* deleteOwnedPasskey(yield* CurrentActor, params.passkeyId, headersOf(request));
      return { ok: true as const };
    }, dieOnBoundary),
  }),
);

export const PasskeySignInHandlers = HttpApiBuilder.group(SpaApi, "passkeySignIn", (handlers) =>
  handlers.handleAll({
    options: ({ payload }) =>
      authenticationOptions({ redirectUrl: payload.redirectUrl }).pipe(dieOnBoundary),
    verify: Effect.fnUntraced(function* ({ payload, request }) {
      const signedIn = yield* signInWithPasskey(headersOf(request), payload);
      yield* forwardSetCookies(signedIn.forwardedHeaders);
      return { redirectUrl: signedIn.redirectUrl };
    }, dieOnBoundary),
  }),
);
