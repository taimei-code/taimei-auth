import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { BETTER_AUTH_METHODS } from "../app";
import { auth } from "../auth";
import { dbSuite } from "./scenario";
import { recordSentry } from "./sentry-recorder";
import { createSessionFor } from "./session-helpers";
import { buildTestApp } from "./test-app";
import { TestDb } from "./test-db";

const app = buildTestApp();
const ORIGIN = "http://localhost:3000";

const postGitHubProvider = (path: string, sessionHeaders: Headers = new Headers()) => {
  const headers = new Headers(sessionHeaders);
  headers.set("content-type", "application/json");
  headers.set("origin", ORIGIN);
  const body = JSON.stringify({ provider: "github" });
  return app.request(`${ORIGIN}${path}`, { method: "POST", headers, body });
};

afterEach(() => mock.restore());

describe("/api/auth/* の mount は auth.handler の reject を Sentry に送る", () => {
  const sentry = recordSentry();

  test.each([
    ["GET", "get-session", undefined],
    ["POST", "sign-in/magic-link", JSON.stringify({ email: "a@example.com" })],
  ])(
    "%s の reject は component=better-auth の error として 1 件送り、Hono 既定と同じ 500 text を返す。better-auth には body を読める Request を渡す",
    async (method, path, body) => {
      const rejection = new Error("upstash down");
      const handler = spyOn(auth, "handler").mockRejectedValue(rejection);
      const consoleError = spyOn(console, "error").mockImplementation(() => {});

      const res = await app.request(`/api/auth/${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body,
      });

      expect([res.status, await res.text()]).toEqual([500, "Internal Server Error"]);
      expect(sentry.exceptions).toEqual([
        [rejection, { level: "error", tags: { component: "better-auth" } }],
      ]);
      expect(consoleError).toHaveBeenCalledTimes(1);
      const [passed] = handler.mock.calls[0] ?? [];
      expect([passed?.method, await passed?.text()]).toEqual([method, body ?? ""]);
    },
  );

  test("resolve した Response はそのまま返し、Sentry には送らない", async () => {
    spyOn(auth, "handler").mockResolvedValue(new Response("ok", { status: 200 }));

    expect((await app.request("/api/auth/ok")).status).toBe(200);

    expect(sentry.exceptions).toEqual([]);
  });
});

test("better-auth の endpoint が使う method はすべて /api/auth/* に mount している (漏れると static fallback が 200 の HTML を返して気付けない)", () => {
  const endpointMethods = Object.values(auth.api).flatMap((endpoint) => endpoint.options.method);
  const mounted: readonly string[] = BETTER_AUTH_METHODS;
  expect(endpointMethods.length).toBeGreaterThan(0);
  expect([...new Set(endpointMethods)].filter((method) => !mounted.includes(method))).toEqual([]);
});

describe("GitHub の連携を後から足す経路 (link-social) は、better-auth に渡す前に塞ぐ", () => {
  const { it } = dbSuite("closed-link-social-");

  it("ログイン済みの user の session の cookie を付けた要求も、better-auth に届かずに 404 で失敗し、連携の行は増えない (連携の追加を画面に足すときは、塞ぎを外し、ADR-0031 の直近のログインの時間窓を条件にする)", function* () {
    const db = yield* TestDb;
    const user = yield* db.seedUser("u1");
    const { headers } = yield* createSessionFor(user.id);
    const before = yield* db.countAccounts(user.id);
    const handler = spyOn(auth, "handler");

    const response = yield* Effect.promise(async () =>
      postGitHubProvider("/api/auth/link-social", headers),
    );

    expect([response.status, handler.mock.calls.length]).toEqual([404, 0]);
    expect(yield* db.countAccounts(user.id)).toBe(before);
  });

  test("表記を変えた path (末尾の /、大文字、//、percent-encoding、query string 付き) も link-social に届かずに 404 になる (better-auth の router は path を完全一致で引き、届けば cookie 無しの要求は 401 になる)", async () => {
    const paths = [
      "/api/auth/link-social",
      "/api/auth/link-social/",
      "/api/auth/Link-Social",
      "/api/auth//link-social",
      "/api/auth/link%2Dsocial",
      "/api/auth/%6Cink-social",
      "/api/auth/link-social?provider=github",
    ];

    const statuses = await Promise.all(
      paths.map(async (path) => [path, (await postGitHubProvider(path)).status]),
    );

    expect(statuses).toEqual(paths.map((path) => [path, 404]));
  });

  test("GitHub でのログインの入口 (sign-in/social と callback/github) は今まで通り better-auth に届く", async () => {
    const handler = spyOn(auth, "handler").mockResolvedValue(new Response(null, { status: 302 }));

    await postGitHubProvider("/api/auth/sign-in/social");
    await app.request(`${ORIGIN}/api/auth/callback/github?code=c&state=s`);

    expect(handler.mock.calls.map(([request]) => new URL(request.url).pathname)).toEqual([
      "/api/auth/sign-in/social",
      "/api/auth/callback/github",
    ]);
  });
});
