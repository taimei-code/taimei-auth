import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import { Authenticated, type CurrentSession } from "../account/actor-contract";
import {
  Reauthenticated,
  type WithinSessionAttemptBudget,
} from "../account/reauthentication-contract";
import { NotFound, RateLimited } from "../failures";
import { IsoDateTime, Ok, SignedIn } from "../spa-contract-schemas";
import { PasskeyAlreadyRegistered, PasskeyLimitReached, PasskeyRejected } from "./errors";

const PasskeyList = Schema.Struct({
  passkeys: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      created_at: IsoDateTime,
      last_used_at: Schema.NullOr(IsoDateTime),
      provider_name: Schema.NullOr(Schema.String),
    }),
  ),
});
export type PasskeyListResponse = typeof PasskeyList.Type;

const StringList = Schema.mutable(Schema.Array(Schema.String));

const Requirement = Schema.Literals(["discouraged", "preferred", "required"]);

const CredentialDescriptor = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  transports: Schema.optionalKey(StringList),
});

export const RegistrationOptions = Schema.Struct({
  rp: Schema.Struct({ name: Schema.String, id: Schema.optionalKey(Schema.String) }),
  user: Schema.Struct({ id: Schema.String, name: Schema.String, displayName: Schema.String }),
  challenge: Schema.String,
  pubKeyCredParams: Schema.mutable(
    Schema.Array(Schema.Struct({ alg: Schema.Finite, type: Schema.Literal("public-key") })),
  ),
  timeout: Schema.optionalKey(Schema.Finite),
  excludeCredentials: Schema.optionalKey(Schema.mutable(Schema.Array(CredentialDescriptor))),
  authenticatorSelection: Schema.optionalKey(
    Schema.Struct({
      authenticatorAttachment: Schema.optionalKey(Schema.Literals(["platform", "cross-platform"])),
      requireResidentKey: Schema.optionalKey(Schema.Boolean),
      residentKey: Schema.optionalKey(Requirement),
      userVerification: Schema.optionalKey(Requirement),
    }),
  ),
  attestation: Schema.optionalKey(Schema.String),
  extensions: Schema.optionalKey(Schema.Struct({ credProps: Schema.optionalKey(Schema.Boolean) })),
  hints: Schema.optionalKey(StringList),
});
export type RegistrationOptions = typeof RegistrationOptions.Type;

export const RegistrationResponse = Schema.Struct({
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
  response: Schema.Struct({
    clientDataJSON: Schema.String,
    attestationObject: Schema.String,
    transports: Schema.optional(StringList),
  }),
  clientExtensionResults: Schema.Record(Schema.String, Schema.Unknown),
  authenticatorAttachment: Schema.optional(Schema.NullOr(Schema.String)),
});
export type RegistrationResponse = typeof RegistrationResponse.Type;

const AuthenticationOptions = Schema.Struct({
  challenge: Schema.String,
  timeout: Schema.optionalKey(Schema.Finite),
  rpId: Schema.optionalKey(Schema.String),
  userVerification: Schema.optionalKey(Requirement),
  hints: Schema.optionalKey(StringList),
});
export type AuthenticationOptions = typeof AuthenticationOptions.Type;

export const AuthenticationResponse = Schema.Struct({
  id: Schema.String,
  rawId: Schema.String,
  type: Schema.Literal("public-key"),
  response: Schema.Struct({
    clientDataJSON: Schema.String,
    authenticatorData: Schema.String,
    signature: Schema.String,
    userHandle: Schema.optional(Schema.NullOr(Schema.String)),
  }),
  clientExtensionResults: Schema.Record(Schema.String, Schema.Unknown),
  authenticatorAttachment: Schema.optional(Schema.NullOr(Schema.String)),
});
export type AuthenticationResponse = typeof AuthenticationResponse.Type;

export class PasskeyChangeBudget extends HttpApiMiddleware.Service<
  PasskeyChangeBudget,
  { requires: CurrentSession; provides: WithinSessionAttemptBudget }
>()("taimei/PasskeyChangeBudget", { error: RateLimited }) {}

export class PasskeyGroup extends HttpApiGroup.make("passkey")
  .add(
    HttpApiEndpoint.get("list", "/api/account/passkeys", { success: PasskeyList }),
    HttpApiEndpoint.post("registrationOptions", "/api/account/passkeys/registration-options", {
      success: RegistrationOptions,
      error: [PasskeyLimitReached],
    })
      .middleware(Reauthenticated)
      .middleware(PasskeyChangeBudget),
    HttpApiEndpoint.post("register", "/api/account/passkeys", {
      payload: RegistrationResponse,
      success: Ok,
      error: [PasskeyRejected, PasskeyAlreadyRegistered, PasskeyLimitReached],
    })
      .middleware(Reauthenticated)
      .middleware(PasskeyChangeBudget),
    HttpApiEndpoint.post("delete", "/api/account/passkeys/:passkeyId/delete", {
      params: { passkeyId: Schema.String },
      success: Ok,
      error: [NotFound],
    }).middleware(PasskeyChangeBudget),
  )
  .middleware(Authenticated) {}

const REDIRECT_URL_MAX_LENGTH = 2048;

export class PasskeySignInBudget extends HttpApiMiddleware.Service<PasskeySignInBudget>()(
  "taimei/PasskeySignInBudget",
  { error: RateLimited },
) {}

export class PasskeySignInGroup extends HttpApiGroup.make("passkeySignIn")
  .add(
    HttpApiEndpoint.post("options", "/api/passkey/sign-in/options", {
      payload: Schema.Struct({
        redirect_url: Schema.optional(
          Schema.String.check(Schema.isMaxLength(REDIRECT_URL_MAX_LENGTH)),
        ),
      }),
      success: AuthenticationOptions,
      error: [PasskeyRejected],
    }),
    HttpApiEndpoint.post("verify", "/api/passkey/sign-in/verify", {
      payload: AuthenticationResponse,
      success: SignedIn,
      error: [PasskeyRejected],
    }),
  )
  .middleware(PasskeySignInBudget) {}

type PasskeySignInEndpoint = HttpApiGroup.Endpoints<typeof PasskeySignInGroup>;

export type PasskeySignInEndpointsLackingIpBudget = [PasskeySignInEndpoint] extends [never]
  ? "パスキーのログインの群に endpoint が無い"
  : PasskeySignInEndpoint extends infer Endpoint
    ? Endpoint extends unknown
      ? [PasskeySignInBudget] extends [HttpApiEndpoint.Middleware<Endpoint>]
        ? never
        : Endpoint
      : never
    : never;
