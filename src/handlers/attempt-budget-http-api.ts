import { Effect, Layer } from "effect";
import { HttpServerRequest } from "effect/http";
import { CurrentSession } from "../account/actor-contract";
import { WithinSessionAttemptBudget } from "../account/reauthentication-contract";
import {
  ATTEMPT_BUDGETS,
  type AttemptBudget,
  spendAttemptBudgetOrRateLimited,
} from "../attempt-budget";
import { ClientReportBudget } from "../client-report/client-report-contract";
import { ChallengeStateBudget, ChallengeVerifyBudget, MfaChangeBudget } from "../mfa/mfa-contract";
import { PasskeyChangeBudget, PasskeySignInBudget } from "../passkey/passkey-contract";
import { getClientContext } from "../request-context";
import type { TtlStore } from "../ttl-store-service";
import { headersOf } from "./request-http-api";

const perIpBudget = (
  budget: AttemptBudget<"allow">,
  subjectOf: (ip: string, endpoint: string) => string,
) =>
  Effect.map(Effect.context<TtlStore>(), (services): ChallengeVerifyBudget["Service"] =>
    Effect.fnUntraced(function* (httpEffect, { endpoint }) {
      const headers = headersOf(yield* HttpServerRequest.HttpServerRequest);
      const subject = subjectOf(getClientContext(headers).ip, endpoint.identifier);
      yield* spendAttemptBudgetOrRateLimited(budget, subject).pipe(Effect.provideContext(services));
      return yield* httpEffect;
    }),
  );

const perSessionBudget = (budget: AttemptBudget<"allow">) =>
  Effect.map(Effect.context<TtlStore>(), (services): MfaChangeBudget["Service"] =>
    Effect.fnUntraced(function* (httpEffect) {
      const session = yield* CurrentSession;
      yield* spendAttemptBudgetOrRateLimited(budget, `session:${session.id}`).pipe(
        Effect.provideContext(services),
      );
      return yield* httpEffect.pipe(Effect.provideService(WithinSessionAttemptBudget, true));
    }),
  );

export const AttemptBudgetsLive = Layer.mergeAll(
  Layer.effect(
    ChallengeVerifyBudget,
    perIpBudget(ATTEMPT_BUDGETS.mfaChallengeVerifyPerIp, (ip) => ip),
  ),
  Layer.effect(
    ChallengeStateBudget,
    perIpBudget(ATTEMPT_BUDGETS.mfaChallengeStatePerIp, (ip) => ip),
  ),
  Layer.effect(MfaChangeBudget, perSessionBudget(ATTEMPT_BUDGETS.mfaChangePerSession)),
  Layer.effect(PasskeyChangeBudget, perSessionBudget(ATTEMPT_BUDGETS.passkeyChangePerSession)),
  Layer.effect(
    PasskeySignInBudget,
    perIpBudget(ATTEMPT_BUDGETS.passkeySignInPerIp, (ip, endpoint) => `${endpoint}:${ip}`),
  ),
  Layer.effect(
    ClientReportBudget,
    perIpBudget(ATTEMPT_BUDGETS.clientReportPerIp, (ip) => ip),
  ),
);
