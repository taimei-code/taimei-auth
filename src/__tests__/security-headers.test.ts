import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Hono } from "hono";
import { clearSiteDataOnSignOut } from "../security-headers";
import { dbSuite, jsonPost } from "./scenario";
import { createSessionFor } from "./session-helpers";
import { buildTestApp } from "./test-app";
import { seedUser } from "./test-db";

const signOutReturning = (status: 200 | 401) => {
  const app = new Hono();
  app.use("/api/auth/sign-out", clearSiteDataOnSignOut);
  app.post("/api/auth/sign-out", (c) => c.json({}, status));
  return app.request("/api/auth/sign-out", { method: "POST" });
};

describe("sign-out の Clear-Site-Data", () => {
  test("成功した sign-out は storage だけを消す。cache を足すと browser が HTTP cache 全体を消し終えるまで画面が移らず、cookies か * を足すと consumer の subdomain の cookie まで消える", async () => {
    expect((await signOutReturning(200)).headers.get("Clear-Site-Data")).toBe('"storage"');
  });

  test("失敗した sign-out は何も消さない。session が残ったまま画面の状態だけが消える", async () => {
    expect((await signOutReturning(401)).headers.get("Clear-Site-Data")).toBeNull();
  });
});

const ORIGIN = "http://localhost";
const SPA_DOCUMENT = '<!doctype html><html><head></head><body><div id="root"></div></body></html>';

const app = () => buildTestApp((spa) => spa.get("*", (c) => c.html(SPA_DOCUMENT)));
const documentResponse = () => app().request(`${ORIGIN}/account`);
const apiResponse = () => app().request(`${ORIGIN}/api/auth/ok`);

describe("SPA の document と API の応答の security の header", () => {
  test("SPA の document の応答は、強制の CSP で frame-ancestors 'none'・script-src 'self'・object-src 'none'・base-uri 'none'・文字列を DOM の sink に渡させない Trusted Types を持ち、X-Frame-Options: DENY を持つ", async () => {
    const response = await documentResponse();
    const directives = (response.headers.get("Content-Security-Policy") ?? "")
      .split(";")
      .map((directive) => directive.trim());

    expect<unknown>(directives).toEqual(
      expect.arrayContaining([
        "frame-ancestors 'none'",
        "script-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ]),
    );
    expect(response.headers.get("X-Frame-Options")).toBe("DENY");
  });

  test.each([
    ["SPA の document", documentResponse],
    ["API", apiResponse],
  ] as const)(
    "%s の応答は X-Content-Type-Options: nosniff と Referrer-Policy: strict-origin-when-cross-origin と Cross-Origin-Resource-Policy: same-origin を持つ",
    async (_, respond) => {
      const { headers } = await respond();

      expect(
        ["X-Content-Type-Options", "Referrer-Policy", "Cross-Origin-Resource-Policy"].map((name) =>
          headers.get(name),
        ),
      ).toEqual(["nosniff", "strict-origin-when-cross-origin", "same-origin"]);
    },
  );

  test("app に組んだ sign-out の応答は Clear-Site-Data を持つ", async () => {
    const response = await app().request(
      `${ORIGIN}/api/auth/sign-out`,
      jsonPost({}, { origin: ORIGIN }),
    );

    expect(response.headers.get("Clear-Site-Data")).not.toBeNull();
  });
});

describe("sign-out が HTTP cache を消さないので、session を読む API の私的な応答を browser に cache させない", () => {
  const { it } = dbSuite("cache-control-test-");

  it.each([["/api/account/memberships"], ["/api/auth/list-sessions"]])(
    "ログインした利用者への %s の応答は Cache-Control: no-store を持つ",
    function* ([path]) {
      const user = yield* seedUser("u1");
      const { headers } = yield* createSessionFor(user.id);

      const response = yield* Effect.promise(async () =>
        app().request(`${ORIGIN}${path}`, { headers }),
      );

      expect([response.status, response.headers.get("Cache-Control")]).toEqual([200, "no-store"]);
    },
  );

  test("session の無い要求への /api/account/memberships の 401 の応答も Cache-Control: no-store を持つ", async () => {
    const response = await app().request(`${ORIGIN}/api/account/memberships`);

    expect([response.status, response.headers.get("Cache-Control")]).toEqual([401, "no-store"]);
  });
});

test.each([
  [
    "API の handler が自分で付けた値はそのまま届き",
    "/api/handler-owned",
    "/api/handler-owned",
    "private, max-age=60",
  ],
  [
    "静的な file には配信元が付けた値のまま届き",
    "/auth/assets/*",
    "/auth/assets/index-abc123.js",
    "public, max-age=31536000, immutable",
  ],
  [
    "配信元が付けない静的な file には付かず",
    "/auth/assets/*",
    "/auth/assets/index-abc123.js",
    null,
  ],
])("Cache-Control は、%s、no-store に置き換えない", async (_, route, path, cacheControl) => {
  const served = buildTestApp((spa) =>
    spa.get(route, (c) => {
      if (cacheControl !== null) c.header("Cache-Control", cacheControl);
      return c.body("export {};", 200, { "content-type": "text/javascript" });
    }),
  );

  const response = await served.request(`${ORIGIN}${path}`);

  expect(response.headers.get("Cache-Control")).toBe(cacheControl);
});
