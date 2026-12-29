import { describe, expect, test } from "bun:test";
import type { Hono } from "hono";
import { buildApp } from "../app";
import { CLIENT_IP_HEADER } from "../client-ip";

const FORGED_IP = "198.51.100.1";
const RESOLVED_IP = "203.0.113.9";
const PROBE_URL = "http://localhost/probe";

const probingApp = (resolveClientIp: (headers: Headers) => string | null) =>
  buildApp({
    resolveClientIp,
    mountStatic: (app) => {
      app.get("/probe", (c) => c.text(c.req.header(CLIENT_IP_HEADER) ?? "none"));
    },
  });

describe("app は、どの入口から request を受けても、入口が決めた client の IP で header を置き直す", () => {
  const forged = { headers: { [CLIENT_IP_HEADER]: FORGED_IP } };
  const entries = [
    ["app.fetch", (app: Hono) => app.fetch(new Request(PROBE_URL, forged))],
    ["app.request", (app: Hono) => app.request(PROBE_URL, forged)],
  ] as const;

  test.each(entries)(
    "%s に client が書いた IP の header があっても、resolveClientIp の答えで置き直し、決められないと消す",
    async (_, send) => {
      const resolved = await send(probingApp(() => RESOLVED_IP));
      const unresolved = await send(probingApp(() => null));

      expect([await resolved.text(), await unresolved.text()]).toEqual([RESOLVED_IP, "none"]);
    },
  );

  test("resolveClientIp は request の header を受け取る", async () => {
    const app = probingApp((headers) => headers.get("x-resolver-input"));

    const res = await app.request(PROBE_URL, { headers: { "x-resolver-input": RESOLVED_IP } });

    expect(await res.text()).toBe(RESOLVED_IP);
  });
});
