import { describe, expect, test } from "bun:test";
import { CONTRACT_ENDPOINT_IDS, sampleRequestOf } from "./consumer-contract-samples";
import { buildTestApp } from "./test-app";

const STATIC_FALLBACK = "static fallback";
const ORIGIN = "http://localhost";

const publicRoutes = () =>
  buildTestApp((app) => {
    app.all("*", () => new Response(STATIC_FALLBACK, { status: 404 }));
  });

describe("consumer の API 契約は、公開の route に載っていない", () => {
  test("契約のすべての endpoint の要求は、handler ではなく静的な配信に落ちる (呼び出し元を確かめない checkMemberships が公開の host から呼べない)", async () => {
    const app = publicRoutes();

    const answers = await Promise.all(
      CONTRACT_ENDPOINT_IDS.map(async (id) => {
        const request = sampleRequestOf(id, ORIGIN);
        request.headers.set("cookie", "__Secure-better-auth.session_token=any");
        const response = await app.request(request);
        return [response.status, await response.text()];
      }),
    );

    expect(answers).toEqual(CONTRACT_ENDPOINT_IDS.map(() => [404, STATIC_FALLBACK]));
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
