import { CompanyId, ConsumerApi, type SessionAnswer } from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer } from "effect";
import { HttpEffect, HttpRouter, HttpServerResponse } from "effect/http";
import { HttpApi, HttpApiBuilder } from "effect/http-api";
import type { Hono } from "hono";
import type { MemberRow } from "@/db/repositories/membership";
import { membershipAnswerOf } from "../company/membership-answer";
import { consumerSessionOf } from "../membership/consumer-session";
import type { AppServices } from "../runtime";
import { dieOnBoundary } from "./request-http-api";
import { httpApiResponder } from "./web-handler-http-api";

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

const consumerRoutes = Layer.mergeAll(HttpApiBuilder.layer(ConsumerApi), noStoreResponses).pipe(
  Layer.provide(ConsumerHandlers),
);

export const consumerApiResponder = (services?: Layer.Layer<AppServices>) =>
  httpApiResponder(consumerRoutes, "consumerApi", services);

export function mountConsumerApi(app: Hono, services?: Layer.Layer<AppServices>): void {
  const respond = consumerApiResponder(services);
  HttpApi.reflect(ConsumerApi, {
    onGroup: () => {},
    onEndpoint: ({ endpoint }) => {
      app.on(endpoint.method, endpoint.path, (c) => respond(c.req.raw));
    },
  });
}
