import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { CompanyId, ConsumerApi, NotSignedIn } from "./contract";
import {
  ACTIVE_COMPANY,
  DELETED_COMPANY,
  faultCookie,
  faultOf,
  SERVED_BY_HEADER,
  SIGNED_IN_COOKIE,
} from "./fixtures";

const signedInSession = {
  user: { id: "user-1", name: "試験の利用者", email: "owner@example.com" },
  currentCompany: { companyId: CompanyId.make(ACTIVE_COMPANY), role: "OWNER" as const },
  members: [
    { userId: "user-1", name: "試験の利用者", email: "owner@example.com", role: "OWNER" as const },
    { userId: "user-2", name: "メンバー", email: "member@example.com", role: "MEMBER" as const },
  ],
  justSignedUp: false,
};

export const ConsumerHandlers = HttpApiBuilder.group(ConsumerApi, "consumer", (handlers) =>
  handlers
    .handle(
      "session",
      Effect.fnUntraced(function* ({ headers }) {
        if (headers.cookie === faultCookie("defect")) {
          return yield* Effect.die(new Error("poc: handler の欠陥"));
        }
        if (headers.cookie === faultCookie("slow")) {
          yield* Effect.sleep("3 seconds");
          return signedInSession;
        }
        if (headers.cookie !== SIGNED_IN_COOKIE) return yield* new NotSignedIn();
        return signedInSession;
      }),
    )
    .handle("checkMemberships", ({ payload }) => {
      if (payload.companyId === ACTIVE_COMPANY) {
        return Effect.succeed({
          _tag: "Active" as const,
          memberUserIds: payload.userIds.filter((userId) => userId === "user-1"),
        });
      }
      if (payload.companyId === DELETED_COMPANY)
        return Effect.succeed({ _tag: "Deleted" as const });
      return Effect.succeed({ _tag: "NotFound" as const });
    }),
);

export const makeConsumerApiHandler = () =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(ConsumerApi).pipe(
      Layer.provide(ConsumerHandlers),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  );

const REDIRECT_TARGET = "/consumer-api/redirect-target";

export const marked = (marker: string, response: Response): Response => {
  const copy = new Response(response.body, response);
  copy.headers.set(SERVED_BY_HEADER, marker);
  return copy;
};

export const withFaults =
  (respond: (request: Request) => Promise<Response>) =>
  async (request: Request): Promise<Response> => {
    const fault = faultOf(request.headers.get("cookie"));
    if (new URL(request.url).pathname === REDIRECT_TARGET) return Response.json(signedInSession);
    if (fault === "bad-body") return Response.json({ unexpected: true });
    if (fault === "missing-route") return new Response("not found", { status: 404 });
    if (fault === "redirect") {
      return new Response(null, { status: 302, headers: { location: REDIRECT_TARGET } });
    }
    return respond(request);
  };
