import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { buildTestApp } from "../../__tests__/test-app";
import { CLIENT_IP_HEADER } from "../../client-ip";
import { canaryToken } from "../canary-token";

const sentry = recordSentry();
const captured = sentry.messages;

describe("canary token endpoint", () => {
  test.each([
    [
      "abc123",
      { "user-agent": "test-agent", referer: "https://example.com/phish" },
      { token_id: "abc123", embed_type: "link-or-form" },
      { userAgent: "test-agent", referer: "https://example.com/phish" },
    ],
    [
      "abc.ico",
      {},
      { token_id: "abc", embed_type: "favicon" },
      { userAgent: "unknown", referer: "unknown" },
    ],
  ])(
    "/auth/canary-token/%s は body の無い 204 を返し、token_id と embed_type を Sentry に送る",
    async (token, headers, tags, seen) => {
      const app = new Hono().route("/", canaryToken);
      const res = await app.request(`/auth/canary-token/${token}`, { headers });

      expect([res.status, await res.text()]).toEqual([204, ""]);
      const url = `http://localhost/auth/canary-token/${token}`;
      expect(captured).toEqual([
        {
          message: "Canary token triggered",
          context: { level: "warning", tags, extra: { url, ...seen } },
        },
      ]);
    },
  );

  test("app では同じ IP の 11 回目が 429 になり、Sentry への送信も止まる", async () => {
    const app = buildTestApp();
    const headers = { [CLIENT_IP_HEADER]: `2001:db8::${crypto.randomUUID().slice(0, 4)}` };

    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await app.request("/auth/canary-token/burst", { headers })).status);
    }

    expect(statuses).toEqual([...Array<number>(10).fill(204), 429]);
    expect(captured).toHaveLength(10);
  });
});
