import { describe, expect, test } from "bun:test";
import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { APIError, createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { auth } from "../auth";
import { DbError } from "../errors";
import { recordSentry } from "./sentry-recorder";

const thrown = new Error("boom");

const memoryOptions = (): BetterAuthOptions => ({
  baseURL: "http://localhost:3000",
  secret: "test-secret-test-secret-test-secret-1234",
  database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
});

function buildThrowingAuth(phase: "hook" | "onRequest" | "endpoint-5xx") {
  const calls: unknown[] = [];
  const throwIt = async () => {
    throw thrown;
  };
  const throwing: BetterAuthPlugin = {
    id: "throwing",
    hooks: {
      before: [
        {
          matcher: (ctx) => phase === "hook" && ctx.path === "/get-session",
          handler: createAuthMiddleware(throwIt),
        },
      ],
    },
    onRequest: phase === "onRequest" ? throwIt : undefined,
    endpoints: {
      boom: createAuthEndpoint("/boom", { method: "GET" }, async () => {
        throw new APIError("INTERNAL_SERVER_ERROR", { message: "internal" });
      }),
    },
  };
  const instance = betterAuth({
    ...memoryOptions(),
    plugins: [throwing],
    onAPIError: {
      onError: (error) => {
        calls.push(error);
      },
    },
  });
  const send = (path: string) =>
    instance.handler(new Request(`http://localhost:3000/api/auth/${path}`));
  return { instance, calls, send };
}

describe("better-auth の router は hook の throw を onAPIError.onError に渡す (機構の固定)", () => {
  test.each([
    ["hook が throw する request", "hook", "get-session", 500, [thrown]],
    ["hook が throw しない request", "hook", "ok", 200, []],
    ["endpoint が 5xx の APIError を throw する request", "endpoint-5xx", "boom", 500, []],
  ] as const)("%s の status と、onError に渡る Error", async (_, phase, path, status, passed) => {
    const { calls, send } = buildThrowingAuth(phase);

    expect((await send(path)).status).toBe(status);

    expect(calls).toHaveLength(passed.length);
    expect(calls[0]).toBe(passed[0]);
  });

  test("auth.api の直呼びは onError を通らず caller に reject する (adapter と二重報告にならない)", async () => {
    const { instance, calls } = buildThrowingAuth("hook");
    await expect(instance.api.getSession({ headers: new Headers() })).rejects.toBe(thrown);
    expect(calls).toHaveLength(0);
  });

  test("onRequest 段の throw は onError に来ず auth.handler が reject する", async () => {
    const { calls, send } = buildThrowingAuth("onRequest");
    await expect(send("get-session")).rejects.toBe(thrown);
    expect(calls).toHaveLength(0);
  });
});

const context = await betterAuth(memoryOptions()).$context;

describe("src/auth.ts の onAPIError.onError", () => {
  const sentry = recordSentry();
  const onAPIError = (auth.options as BetterAuthOptions).onAPIError;
  const sentFor = (error: unknown) => {
    sentry.reset();
    if (!onAPIError?.onError) throw new Error("src/auth.ts に onAPIError.onError が無い");
    expect(onAPIError.onError(error, context)).toBeUndefined();
    return sentry.exceptions.map(([sent, hint]) => [sent, hint?.level, hint?.tags?.component]);
  };

  test("boundary error は cause を warning、component=better-auth で送る", () => {
    const cause = new Error("pg down");
    expect(sentFor(new DbError({ cause }))).toEqual([[cause, "warning", "better-auth"]]);
  });

  test.each([
    ["4xx の APIError は意図した client-facing failure なので送らない", "BAD_REQUEST", 400, []],
    ["statusCode 499 の APIError は送らない", "BAD_REQUEST", 499, []],
    [
      "statusCode 500 以上の APIError は better-auth 内部の失敗なので error で送る",
      "INTERNAL_SERVER_ERROR",
      500,
      ["error"],
    ],
  ] as const)("%s", (_, status, statusCode, levels) => {
    const sent = sentFor(new APIError(status, undefined, undefined, statusCode));
    expect(sent.map(([, level]) => level)).toEqual([...levels]);
  });

  test("throw: true は使わない (Hono まで上げると Sentry に届かず Set-Cookie も失う)", () => {
    expect(onAPIError?.throw).toBeFalsy();
  });
});
