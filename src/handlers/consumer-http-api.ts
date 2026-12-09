import { CompanyId, ConsumerApi, NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { MemberRow } from "@/db/repositories/membership";
import { membershipAnswerOf } from "../company/membership-answer";
import { consumerSessionOf } from "../membership/consumer-session";
import type { AppServices } from "../runtime";
import { dieOnBoundary } from "./request-http-api";
import { runtimeServices } from "./spa-http-api";

const memberSeenByConsumer = (row: MemberRow) => ({
  userId: row.userId,
  name: row.userName,
  email: row.userEmail,
  role: row.role,
});

const sessionOfCookie = Effect.fnUntraced(function* (cookie: string | undefined) {
  const seen = yield* consumerSessionOf(new Headers(cookie === undefined ? {} : { cookie }));
  if (seen._tag === "NotSignedIn") return yield* new NotSignedIn();
  const { user, session, currentCompany } = seen;
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      image: user.image ?? null,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    },
    session: { id: session.id, expiresAt: session.expiresAt.toISOString() },
    currentCompany: currentCompany
      ? { companyId: CompanyId.make(currentCompany.companyId), role: currentCompany.role }
      : null,
    members: seen.members.map(memberSeenByConsumer),
    justSignedUp: seen.justSignedUp,
  };
}, dieOnBoundary);

const ConsumerHandlers = HttpApiBuilder.group(ConsumerApi, "consumer", (handlers) =>
  handlers
    .handle("session", ({ headers }) => sessionOfCookie(headers.cookie))
    .handle("checkMemberships", ({ payload }) =>
      membershipAnswerOf(payload.companyId, payload.userIds).pipe(dieOnBoundary),
    ),
);

const makeConsumerApiHandler = (services: Layer.Layer<AppServices>) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(ConsumerApi).pipe(
      Layer.provide(ConsumerHandlers),
      HttpRouter.provideRequest(services),
      Layer.provide(services),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

export const consumerApiResponder = (services?: Layer.Layer<AppServices>) => {
  let consumerApi: ReturnType<typeof makeConsumerApiHandler> | undefined;
  return (request: Request): Promise<Response> => {
    consumerApi ??= makeConsumerApiHandler(services ?? runtimeServices());
    return consumerApi.handler(request);
  };
};
