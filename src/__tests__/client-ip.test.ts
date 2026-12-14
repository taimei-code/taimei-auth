import { describe, expect, test } from "bun:test";
import { buildApp } from "../app";
import { CLIENT_IP_HEADER, withClientIp } from "../client-ip";

const post = (headers: Record<string, string>) =>
  new Request("https://auth.example/api/auth/sign-in/magic-link", {
    method: "POST",
    headers,
    body: JSON.stringify({ email: "a@example.com" }),
  });

describe("入口が決めた client の IP を request に置く", () => {
  test("client が送った同じ名前の header は、入口が決めた IP で上書きする", () => {
    const request = withClientIp(post({ [CLIENT_IP_HEADER]: "198.51.100.1" }), "203.0.113.9");
    expect(request.headers.get(CLIENT_IP_HEADER)).toBe("203.0.113.9");
  });

  test("入口が IP を決められない時は header を置かず、client が送った値も消す", () => {
    const request = withClientIp(post({ [CLIENT_IP_HEADER]: "198.51.100.1" }), null);
    expect(request.headers.get(CLIENT_IP_HEADER)).toBeNull();
  });

  test("method・URL・body・他の header は変えない", async () => {
    const original = post({ "content-type": "application/json" });
    const request = withClientIp(post({ "content-type": "application/json" }), "203.0.113.9");

    expect(request.method).toBe("POST");
    expect(request.url).toBe(original.url);
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(await request.text()).toBe(await original.text());
  });
});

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
  const forgedHeaders = { [CLIENT_IP_HEADER]: FORGED_IP };

  test("app.fetch に client が書いた IP の header があっても、resolveClientIp の答えで置き直す", async () => {
    const app = probingApp(() => RESOLVED_IP);

    const res = await app.fetch(new Request(PROBE_URL, { headers: forgedHeaders }));

    expect(await res.text()).toBe(RESOLVED_IP);
  });

  test("app.request に client が書いた IP の header があっても、resolveClientIp の答えで置き直す", async () => {
    const app = probingApp(() => RESOLVED_IP);

    const res = await app.request(PROBE_URL, { headers: forgedHeaders });

    expect(await res.text()).toBe(RESOLVED_IP);
  });

  test("resolveClientIp が IP を決められないと、app.fetch でも app.request でも client が書いた IP の header を消す", async () => {
    const app = probingApp(() => null);

    const viaFetch = await app.fetch(new Request(PROBE_URL, { headers: forgedHeaders }));
    const viaRequest = await app.request(PROBE_URL, { headers: forgedHeaders });

    expect([await viaFetch.text(), await viaRequest.text()]).toEqual(["none", "none"]);
  });

  test("resolveClientIp は request の header を受け取る", async () => {
    const app = probingApp((headers) => headers.get("x-resolver-input"));

    const res = await app.request(PROBE_URL, { headers: { "x-resolver-input": RESOLVED_IP } });

    expect(await res.text()).toBe(RESOLVED_IP);
  });
});
