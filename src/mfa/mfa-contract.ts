import { Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import { Authenticated, type CurrentSession } from "../account/actor-contract";
import {
  Reauthenticated,
  type WithinSessionAttemptBudget,
} from "../account/reauthentication-contract";
import { RateLimited } from "../failures";
import { Ok, SignedIn, WireStruct } from "../spa-contract-schemas";
import {
  AlreadyEnabled,
  ChallengeExpired,
  EnrollmentChanged,
  InvalidCode,
  Locked,
  NotEnabled,
} from "./errors";

const MfaCode = Schema.String.check(Schema.isBetweenLength(1, 64));
const CodeKind = Schema.Literals(["totp", "recovery_code"]);
export type MfaCodeKind = typeof CodeKind.Type;

export const MfaStatus = WireStruct({
  enabled: Schema.Boolean,
  recoveryCodesRemaining: Schema.Finite,
});

export const MfaEnrollment = WireStruct({
  totpUri: Schema.String.check(Schema.isMinLength(1)),
  recoveryCodes: Schema.mutable(Schema.Array(Schema.String)).check(Schema.isMinLength(1)),
  enrollmentId: Schema.String.check(Schema.isMinLength(1)),
});

const ActivateRequest = WireStruct({
  code: MfaCode,
  enrollmentId: Schema.String.check(Schema.isMinLength(1)),
});
const CodeWithKind = Schema.Struct({ code: MfaCode, kind: CodeKind });
const ChallengeState = Schema.Struct({ pending: Schema.Boolean });

export class ChallengeVerifyBudget extends HttpApiMiddleware.Service<ChallengeVerifyBudget>()(
  "taimei/ChallengeVerifyBudget",
  { error: RateLimited },
) {}

export class ChallengeStateBudget extends HttpApiMiddleware.Service<ChallengeStateBudget>()(
  "taimei/ChallengeStateBudget",
  { error: RateLimited },
) {}

export class MfaChangeBudget extends HttpApiMiddleware.Service<
  MfaChangeBudget,
  { requires: CurrentSession; provides: WithinSessionAttemptBudget }
>()("taimei/MfaChangeBudget", { error: RateLimited }) {}

export class MfaGroup extends HttpApiGroup.make("mfa")
  .add(
    HttpApiEndpoint.get("status", "/api/account/mfa", { success: MfaStatus }),
    HttpApiEndpoint.post("enroll", "/api/account/mfa/enroll", {
      success: MfaEnrollment,
      error: [AlreadyEnabled, EnrollmentChanged],
    })
      .middleware(Reauthenticated)
      .middleware(MfaChangeBudget),
    HttpApiEndpoint.post("activate", "/api/account/mfa/activate", {
      payload: ActivateRequest,
      success: Ok,
      error: [InvalidCode, Locked, EnrollmentChanged, AlreadyEnabled],
    })
      .middleware(Reauthenticated)
      .middleware(MfaChangeBudget),
    HttpApiEndpoint.post("disable", "/api/account/mfa/disable", {
      payload: CodeWithKind,
      success: Ok,
      error: [InvalidCode, Locked, NotEnabled],
    }).middleware(MfaChangeBudget),
  )
  .middleware(Authenticated) {}

export class MfaChallengeGroup extends HttpApiGroup.make("mfaChallenge").add(
  HttpApiEndpoint.get("state", "/api/mfa/challenge", { success: ChallengeState }).middleware(
    ChallengeStateBudget,
  ),
  HttpApiEndpoint.post("verify", "/api/mfa/challenge/verify", {
    payload: CodeWithKind,
    success: SignedIn,
    error: [InvalidCode, Locked, ChallengeExpired],
  }).middleware(ChallengeVerifyBudget),
) {}
