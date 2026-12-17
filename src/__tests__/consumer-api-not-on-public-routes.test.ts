import { describe, expect, test } from "bun:test";
import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { buildTestApp } from "./test-app";

const STATIC_FALLBACK = "static fallback";

const publicRoutes = () =>
  buildTestApp((app) => {
    app.all("*", () => new Response(STATIC_FALLBACK, { status: 404 }));
  });

describe("consumer の API 契約は、公開の route に載っていない", () => {
  test("契約の path の GET と POST は、handler ではなく静的な配信に落ちる (呼び出し元を確かめない checkMemberships が公開の host から呼べない)", async () => {
    const app = publicRoutes();

    const session = await app.request(`${CONSUMER_API_PATH}/session`, {
      headers: { cookie: "__Secure-better-auth.session_token=any" },
    });
    const memberships = await app.request(`${CONSUMER_API_PATH}/check-memberships`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: `cmp_${"a".repeat(24)}`, userIds: [] }),
    });

    expect([
      [session.status, await session.text()],
      [memberships.status, await memberships.text()],
    ]).toEqual([
      [404, STATIC_FALLBACK],
      [404, STATIC_FALLBACK],
    ]);
  });

  test("公開の route に /rpc の path の POST を送ると、RPC の handler ではなく静的な配信に落ちる (Connect の RPC を公開の host から呼べない)", async () => {
    const rpc = await publicRoutes().request("/rpc/auth.v1.AuthService/GetSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });

    expect([rpc.status, await rpc.text()]).toEqual([404, STATIC_FALLBACK]);
  });
});
