import { Effect, Layer } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { Hono } from "hono";
import { csrf } from "hono/csrf";
import type { ReauthenticationOperation } from "@/db/enums";
import { Authenticated, CurrentActor, CurrentSession } from "../account/actor-contract";
import { requireRecentSignIn } from "../account/reauthentication";
import { REAUTHENTICATED_OPERATIONS, Reauthenticated } from "../account/reauthentication-contract";
import type { AuditLog } from "../audit/ports";
import { UserRepo } from "../account/ports";
import { AuthApi } from "../auth-service";
import { requireActor } from "../membership/guard";
import type { AppServices } from "../runtime";
import { SentryService } from "../sentry";
import { SpaApi } from "../spa-contract";
import { spaEndpointTable } from "../spa-contract-table";
import { AccountHandlers } from "./account-http-api";
import { AttemptBudgetsLive } from "./attempt-budget-http-api";
import { CompanyHandlers } from "./company-http-api";
import { FeatureGateLive, ReleasedFeaturesHandlers } from "./feature-flag-http-api";
import { InvitationHandlers } from "./invitation-http-api";
import { MembershipHandlers } from "./membership-http-api";
import { MfaChallengeHandlers, MfaHandlers } from "./mfa-http-api";
import { PasskeyHandlers, PasskeySignInHandlers } from "./passkey-http-api";
import { headersOf } from "./request-http-api";
import { httpApiResponder } from "./web-handler-http-api";

const AuthenticatedLive = Layer.effect(
  Authenticated,
  Effect.gen(function* () {
    const services = yield* Effect.context<AuthApi | UserRepo | SentryService>();
    return Authenticated.of(
      Effect.fnUntraced(function* (httpEffect) {
        const request = yield* HttpServerRequest.HttpServerRequest;
        const { actor, session } = yield* requireActor(headersOf(request)).pipe(
          Effect.provideContext(services),
        );
        return yield* httpEffect.pipe(
          Effect.provideService(CurrentActor, actor),
          Effect.provideService(CurrentSession, session),
        );
      }),
    );
  }),
);

const operationByEndpoint: ReadonlyMap<string, ReauthenticationOperation> = new Map(
  Object.entries(REAUTHENTICATED_OPERATIONS),
);

const ReauthenticatedLive = Layer.effect(
  Reauthenticated,
  Effect.gen(function* () {
    const services = yield* Effect.context<AuditLog | SentryService>();
    return Reauthenticated.of(
      Effect.fnUntraced(function* (httpEffect, { group, endpoint }) {
        const key = `${group.identifier}.${endpoint.identifier}`;
        const operation = operationByEndpoint.get(key);
        if (operation === undefined) {
          return yield* Effect.die(new Error(`再認証の表に無い endpoint: ${key}`));
        }
        yield* requireRecentSignIn({
          actor: yield* CurrentActor,
          session: yield* CurrentSession,
          operation,
          headers: headersOf(yield* HttpServerRequest.HttpServerRequest),
        }).pipe(Effect.provideContext(services));
        return yield* httpEffect;
      }),
    );
  }),
);

const spaRoutes = HttpApiBuilder.layer(SpaApi).pipe(
  Layer.provide([
    AccountHandlers,
    MembershipHandlers,
    CompanyHandlers,
    InvitationHandlers,
    MfaHandlers,
    MfaChallengeHandlers,
    PasskeyHandlers,
    PasskeySignInHandlers,
    ReleasedFeaturesHandlers,
  ]),
  Layer.provide([AuthenticatedLive, AttemptBudgetsLive, ReauthenticatedLive, FeatureGateLive]),
);

export function mountSpaApi(app: Hono, services?: Layer.Layer<AppServices>): void {
  const respond = httpApiResponder(spaRoutes, "spaApi", services);
  const csrfProtection = csrf();
  for (const { method, path } of spaEndpointTable()) {
    app.on(method, path, csrfProtection, (c) => respond(c.req.raw));
  }
}
