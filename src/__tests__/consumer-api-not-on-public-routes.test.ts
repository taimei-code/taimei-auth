import { describe, expect, test } from "bun:test";
import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { buildApp } from "../app";

const STATIC_FALLBACK = "static fallback";

const publicRoutes = () =>
  buildApp({
    mountStatic: (app) => {
      app.all("*", () => new Response(STATIC_FALLBACK, { status: 404 }));
    },
  });

describe("consumer の API 契約は、公開の route に載っていない", () => {
  test("契約の path への要求は、handler ではなく静的な配信に落ちる (公開の route に載せると、Service Key の無い checkMemberships が誰でも呼べる)", async () => {
    const app = publicRoutes();

    const session = await app.request(`${CONSUMER_API_PATH}/session`, {
      headers: { cookie: "__Secure-better-auth.session_token=any" },
    });
    const memberships = await app.request(`${CONSUMER_API_PATH}/check-memberships`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: `cmp_${"a".repeat(24)}`, userIds: [] }),
    });

    expect([await session.text(), await memberships.text()]).toEqual([
      STATIC_FALLBACK,
      STATIC_FALLBACK,
    ]);
  });
});
