import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { ServiceKeyMisconfigured, ServiceKeyRejected } from "../failures";
import { parseServiceKeys, type ServiceKeys, verifyServiceKey } from "../service-key";
import { grepLines } from "./source-scan";

const originalEnv = { ...process.env };

beforeEach(() => {
  delete process.env.AUTH_SERVICE_KEY;
  delete process.env.AUTH_SERVICE_KEY_PREVIOUS;
  delete process.env.APP_ENV;
});

afterEach(() => {
  process.env = { ...originalEnv };
});

type ServiceKeysCase = [string, string | undefined, string | undefined, ServiceKeys];

const SERVICE_KEYS_CASES: ServiceKeysCase[] = [
  ["active のみ", "active-key", undefined, { _tag: "ActiveOnly", active: "active-key" }],
  [
    "active + previous",
    "active-key",
    "previous-key",
    { _tag: "Rotating", active: "active-key", previous: "previous-key" },
  ],
  ["previous のみ", undefined, "previous-key", { _tag: "PreviousOnly", previous: "previous-key" }],
  ["両方 unset", undefined, undefined, { _tag: "Unset" }],
  [
    "active が空文字で previous が set",
    "",
    "previous-key",
    { _tag: "PreviousOnly", previous: "previous-key" },
  ],
  [
    "active が set で previous が空文字",
    "active-key",
    "",
    { _tag: "ActiveOnly", active: "active-key" },
  ],
  ["両方空文字", "", "", { _tag: "Unset" }],
];

describe("parseServiceKeys", () => {
  test.each(SERVICE_KEYS_CASES)("%s → 状態の表のとおり", (_, active, previous, expected) => {
    expect(parseServiceKeys(active, previous)).toEqual(expected);
  });
});

describe("verifyServiceKey", () => {
  const rejected = (presented: string | undefined) =>
    Effect.runSync(Effect.flip(verifyServiceKey(presented)));

  test("active と一致 → 通す", () => {
    process.env.AUTH_SERVICE_KEY = "active-key";
    expect(Effect.runSync(verifyServiceKey("active-key"))).toBeUndefined();
  });

  test("previous と一致 → 通す", () => {
    process.env.AUTH_SERVICE_KEY = "active-key";
    process.env.AUTH_SERVICE_KEY_PREVIOUS = "previous-key";
    expect(Effect.runSync(verifyServiceKey("previous-key"))).toBeUndefined();
  });

  test("previous のみ → ServiceKeyMisconfigured (503)、previous の key を示しても通さない", () => {
    process.env.AUTH_SERVICE_KEY_PREVIOUS = "previous-key";
    expect(rejected("previous-key")).toBeInstanceOf(ServiceKeyMisconfigured);
  });

  test.each([
    ["鍵が違う", "wrong-key"],
    ["鍵が無い", undefined],
    ["鍵が空文字", ""],
  ])("%s (提示 %j) と ServiceKeyRejected (401) を返す", (_, presented) => {
    process.env.AUTH_SERVICE_KEY = "active-key";
    const failure = rejected(presented);
    expect(failure).toBeInstanceOf(ServiceKeyRejected);
  });

  test.each([
    ["production の時", "production"],
    ["development の時", "development"],
    ["APP_ENV が無い時", undefined],
    ["staging の時", "staging"],
  ])("%s も、鍵が未設定なら ServiceKeyMisconfigured (503) を返し、warn を出さない (APP_ENV=%s)", (_, appEnv) => {
    if (appEnv !== undefined) process.env.APP_ENV = appEnv;
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(rejected(undefined)).toBeInstanceOf(ServiceKeyMisconfigured);
      expect(warn).toHaveBeenCalledTimes(0);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("service key の封じ込め (静的 tripwire)", () => {
  test("鍵は timingSafeEqual (digest 経由) で 1 回だけ比べる", () => {
    expect(grepLines("timingSafeEqual\\(", "src/service-key.ts")).toHaveLength(1);
  });

  test("X-Service-Key header を読むのは app.ts の /rpc/* middleware の 1 行だけ", () => {
    expect(
      grepLines('c\\.req\\.header\\("X-Service-Key"\\)', "src", { tests: "exclude" }),
    ).toHaveLength(1);
  });
});
