import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { buildApp } from "../app";
import { recordSentry } from "./sentry-recorder";

const originalEnv = { ...process.env };
const app = buildApp({ mountStatic: () => {} });
const { exceptions: captured } = recordSentry();
const UNKNOWN_RPC = "http://localhost/rpc/auth.v1.AuthService/Nope";

const request = (headers: Record<string, string> = {}) => app.request(UNKNOWN_RPC, { headers });

beforeEach(() => {
  delete process.env.AUTH_SERVICE_KEY;
  delete process.env.AUTH_SERVICE_KEY_PREVIOUS;
  delete process.env.APP_ENV;
});

afterEach(() => {
  process.env = { ...originalEnv };
  expect(captured).toHaveLength(0);
});

describe("/rpc/* の service key middleware (応答 byte 不変、Sentry 0 件)", () => {
  test.each([
    ["不一致", { "X-Service-Key": "wrong" }],
    ["未提示", {}],
  ])("不一致 / 未提示 (%s) → 401 JSON", async (_, headers) => {
    process.env.AUTH_SERVICE_KEY = "k";
    const res = await request(headers);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('{"_tag":"ServiceKeyRejected"}');
    expect(res.headers.get("content-type")).toBe("application/json");
  });

  test.each([
    "production",
    "development",
  ])("未設定なら APP_ENV=%s でも 503 JSON", async (appEnv) => {
    process.env.APP_ENV = appEnv;
    const res = await request({ "X-Service-Key": "any" });
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"_tag":"ServiceKeyMisconfigured"}');
    expect(res.headers.get("content-type")).toBe("application/json");
  });

  test("一致 → next() が呼ばれ rpc router の 404", async () => {
    process.env.AUTH_SERVICE_KEY = "k";
    const res = await request({ "X-Service-Key": "k" });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('{"_tag":"NotFound"}');
  });

  test.each([
    ["新", "k"],
    ["旧", "old"],
  ])("新と旧の両方が設定済みなら、%s の key で next() が呼ばれ rpc router の 404", async (_, key) => {
    process.env.AUTH_SERVICE_KEY = "k";
    process.env.AUTH_SERVICE_KEY_PREVIOUS = "old";
    const res = await request({ "X-Service-Key": key });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe('{"_tag":"NotFound"}');
  });

  test("新と旧の両方が設定済みでも、どちらとも違う key は 401 JSON", async () => {
    process.env.AUTH_SERVICE_KEY = "k";
    process.env.AUTH_SERVICE_KEY_PREVIOUS = "old";
    const res = await request({ "X-Service-Key": "wrong" });
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('{"_tag":"ServiceKeyRejected"}');
  });

  test("新が未設定で旧だけが設定済みなら、旧の key を示しても 503 JSON", async () => {
    process.env.AUTH_SERVICE_KEY_PREVIOUS = "old";
    const res = await request({ "X-Service-Key": "old" });
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"_tag":"ServiceKeyMisconfigured"}');
    expect(res.headers.get("content-type")).toBe("application/json");
  });
});
