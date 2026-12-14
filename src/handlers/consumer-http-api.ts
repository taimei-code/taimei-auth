import { CompanyId, ConsumerApi, type SessionAnswer } from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer } from "effect";
import { HttpEffect, HttpRouter, HttpServer, HttpServerResponse } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import type { Hono } from "hono";
import type { MemberRow } from "@/db/repositories/membership";
import { membershipAnswerOf } from "../company/membership-answer";
import { consumerSessionOf } from "../membership/consumer-session";
import type { AppServices } from "../runtime";
import { httpApiErrorReporterLayer } from "./reporter-http-api";
import { dieOnBoundary, runtimeServices } from "./request-http-api";

const memberSeenByConsumer = (row: MemberRow): SessionAnswer["members"][number] => ({
  userId: row.userId,
  name: row.userName,
  email: row.userEmail,
  role: row.role,
});

const NO_STORE = "private, no-store";

const noStoreResponses = HttpRouter.middleware(
  (httpEffect) =>
    Effect.andThen(
      HttpEffect.appendPreResponseHandler((_request, response) =>
        Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", NO_STORE)),
      ),
      httpEffect,
    ),
  { global: true },
);

const sessionAnswerOf = Effect.fnUntraced(function* (cookie: string | undefined) {
  const { user, currentCompany, members, justSignedUp } = yield* consumerSessionOf(
    new Headers(cookie === undefined ? {} : { cookie }),
  );
  return {
    user: { id: user.id, name: user.name },
    currentCompany: currentCompany
      ? { companyId: CompanyId.make(currentCompany.companyId), role: currentCompany.role }
      : null,
    members: members.map(memberSeenByConsumer),
    justSignedUp,
  } satisfies SessionAnswer;
}, dieOnBoundary);

const ConsumerHandlers = HttpApiBuilder.group(ConsumerApi, "consumer", (handlers) =>
  handlers
    .handle("session", ({ headers }) => sessionAnswerOf(headers.cookie))
    .handle("checkMemberships", ({ payload }) =>
      membershipAnswerOf(payload.companyId, payload.userIds).pipe(dieOnBoundary),
    ),
);

const makeConsumerApiHandler = (services: Layer.Layer<AppServices>) =>
  HttpRouter.toWebHandler(
    Layer.mergeAll(HttpApiBuilder.layer(ConsumerApi), noStoreResponses).pipe(
      Layer.provide(ConsumerHandlers),
      HttpRouter.provideRequest(services),
      Layer.provide(services),
      Layer.provide(httpApiErrorReporterLayer("consumerApi")),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

export const consumerApiResponder = (
  services?: Layer.Layer<AppServices>,
): ((request: Request) => Promise<Response>) => {
  let consumerHandler: ReturnType<typeof makeConsumerApiHandler> | undefined;
  return (request) => {
    consumerHandler ??= makeConsumerApiHandler(services ?? runtimeServices());
    return consumerHandler.handler(request);
  };
};

export function mountConsumerApi(app: Hono, services?: Layer.Layer<AppServices>): void {
  const respond = consumerApiResponder(services);
  HttpApi.reflect(ConsumerApi, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      app.on(endpoint.method, endpoint.path, (c) => respond(c.req.raw));
    },
  });
}
