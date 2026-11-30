import { Cause, Context, Effect, ErrorReporter, Layer } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest } from "effect/http";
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
import { type AppServices, getRuntime } from "../runtime";
import { SentryService } from "../sentry";
import { SpaApi } from "../spa-contract";
import { spaEndpointTable } from "../spa-contract-table";
import { AccountHandlers } from "./account-http-api";
import { AttemptBudgetsLive } from "./attempt-budget-http-api";
import { parseClientFacingError, settleCause } from "./client-facing-error";
import { CompanyHandlers } from "./company-http-api";
import { FeatureGateLive, ReleasedFeaturesHandlers } from "./feature-flag-http-api";
import { InvitationHandlers } from "./invitation-http-api";
import { MembershipHandlers } from "./membership-http-api";
import { MfaChallengeHandlers, MfaHandlers } from "./mfa-http-api";
import { PasskeyHandlers, PasskeySignInHandlers } from "./passkey-http-api";
import { headersOf } from "./request-http-api";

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

const reported = new WeakSet<object>();

const markReportable = (reason: Cause.Reason<unknown>) => {
  if (reason._tag === "Interrupt") return false;
  const value = reason._tag === "Fail" ? reason.error : reason.defect;
  if (typeof value !== "object" || value === null) return true;
  if (reported.has(value) || ErrorReporter.isIgnored(value)) return false;
  reported.add(value);
  return true;
};

const sentryReporter: ErrorReporter.ErrorReporter = {
  [ErrorReporter.TypeId]: ErrorReporter.TypeId,
  report: ({ cause, fiber }) => {
    const reportable = cause.reasons.filter(markReportable);
    if (reportable.length === 0) return;
    const request = Context.getOrUndefined(fiber.context, HttpServerRequest.HttpServerRequest);
    const method = request?.method;
    const path = request && new URL(request.url, "http://localhost").pathname;
    settleCause(Cause.fromReasons(reportable), parseClientFacingError, {
      label: `[spaApi] ${method} ${path}`,
      tags: { handler: "spaApi" },
      extra: { method, path },
    });
  },
};

const makeSpaApiHandler = (services: Layer.Layer<AppServices>) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(SpaApi).pipe(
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
      HttpRouter.provideRequest(services),
      Layer.provide(services),
      Layer.provide(ErrorReporter.layer([sentryReporter])),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

export const runtimeServices = (): Layer.Layer<AppServices> =>
  Layer.effectContext(getRuntime().contextEffect);

export function mountSpaApi(app: Hono, services?: Layer.Layer<AppServices>): void {
  let spaHandler: ReturnType<typeof makeSpaApiHandler> | undefined;
  const respond = (request: Request) => {
    spaHandler ??= makeSpaApiHandler(services ?? runtimeServices());
    return spaHandler.handler(request);
  };
  const csrfProtection = csrf();
  for (const { method, path } of spaEndpointTable()) {
    app.on(method, path, csrfProtection, (c) => respond(c.req.raw));
  }
}
