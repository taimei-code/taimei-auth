import { describe, expect, spyOn } from "bun:test";
import { Effect } from "effect";
import { Hono } from "hono";
import { eachSeedAsync, urlLike } from "../../__tests__/generated";
import { withSpy } from "../../__tests__/live-runner";
import { dbSuite, respond, world } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { createSessionFor } from "../../__tests__/session-helpers";
import { auth } from "../../auth";
import { UserRepo } from "../../repositories";
import { validateRedirectUrl } from "../../url-allowlist";
import { authEntryRedirect } from "../auth-entry-redirect";
import { SESSION_COOKIE_HEADER } from "./helpers";

const P = "aer-test-";
const { it } = dbSuite(P);
const { exceptions: captured } = recordSentry();

const FIXTURE_BODY = "spa-shell-fixture";
const PASS = [200, FIXTURE_BODY] as const;
const redirectTo = (location: string) => [302, location] as const;

const REDIRECT_URL = "http://auth.taimei-code.localhost:3100/account";
const VALID_QUERY = `service_name=accounts&redirect_url=${encodeURIComponent(REDIRECT_URL)}`;
const APP_URL = "https://app.taimei-code.com/dashboard?tab=1&x=2#top";
const INVITED_QUERY = `service_name=taimei&redirect_url=${encodeURIComponent(APP_URL)}&invitation_token=inv-abc`;
const COMPANY_SIGNUP =
  "/auth/signup/company?service_name=accounts&redirect_url=http%3A%2F%2Fauth.taimei-code.localhost%3A3100%2Faccount";
const ACCEPTANCE =
  "/auth/signup/accept-invitation?invitation_token=inv-abc&service_name=taimei&redirect_url=https%3A%2F%2Fapp.taimei-code.com%2Fdashboard%3Ftab%3D1%26x%3D2%23top";
const longUrl = (total: number) => `${REDIRECT_URL}?p=`.padEnd(total, "a");
const TOKEN_256 = "t".repeat(256);

type Visitor =
  | "未ログイン"
  | "失効した session"
  | "user の行が無い session"
  | "所属あり"
  | "所属なし";

const cookieFor = Effect.fnUntraced(function* (visitor: Visitor) {
  if (visitor === "未ログイン") return undefined;
  if (visitor === "失効した session") return SESSION_COOKIE_HEADER.cookie;
  const w = yield* world("visitor");
  const user = visitor === "所属あり" ? w.owner : yield* w.join("none", "NONE");
  const { headers } = yield* createSessionFor(user.id);
  if (visitor === "user の行が無い session") {
    yield* UserRepo.use((users) => users.deleteUser(user.id));
  }
  return headers.get("cookie") ?? undefined;
});

const answered = Effect.fnUntraced(function* (path: string, cookie: string | undefined) {
  const app = new Hono();
  app.use("/auth/*", authEntryRedirect);
  app.get("/auth/*", (c) => c.html(FIXTURE_BODY));
  const headers: Record<string, string> = cookie === undefined ? {} : { cookie };
  const response = yield* respond(app, { method: "GET", path, headers });
  const text = yield* Effect.promise(() => response.text());
  return [response.status, response.headers.get("location") ?? text];
});

type Row = readonly [string, Visitor, string, readonly [number, string]];

const rows: readonly Row[] = [
  [
    "招待の token があっても redirect しない",
    "未ログイン",
    `/auth/?${VALID_QUERY}&invitation_token=inv-abc`,
    PASS,
  ],
  ["500 にせず SPA を返す", "失効した session", `/auth/?${VALID_QUERY}`, PASS],
  ["session が無いとみなし SPA を返す", "user の行が無い session", `/auth/?${VALID_QUERY}`, PASS],
  ["/auth/error は表示できる", "所属あり", `/auth/error?${VALID_QUERY}`, PASS],
  [
    "magic link の着地は redirect しない",
    "所属あり",
    `/auth/verify-magic-link?${VALID_QUERY}`,
    PASS,
  ],
  ["末尾の / が無い /auth は redirect しない", "所属あり", `/auth?${VALID_QUERY}`, PASS],
  [
    "誘導先の事業所の作成画面はもう一度 redirect しない",
    "所属なし",
    `/auth/signup/company?${VALID_QUERY}`,
    PASS,
  ],
  [
    "allowlist 外の redirect_url へは移さない",
    "所属あり",
    `/auth/?service_name=accounts&redirect_url=${encodeURIComponent("https://evil.com/")}`,
    PASS,
  ],
  [
    "2049 文字の sign_up_url では移さない",
    "所属あり",
    `/auth/?${VALID_QUERY}&sign_up_url=${encodeURIComponent(longUrl(2049))}`,
    PASS,
  ],
  [
    "257 文字の invitation_token では移さない",
    "所属あり",
    `/auth/?${VALID_QUERY}&invitation_token=${TOKEN_256}t`,
    PASS,
  ],
  [
    "256 文字の invitation_token は受諾画面へ移す",
    "所属あり",
    `/auth/?${VALID_QUERY}&invitation_token=${TOKEN_256}`,
    redirectTo(
      `/auth/signup/accept-invitation?invitation_token=${TOKEN_256}&service_name=accounts&redirect_url=${encodeURIComponent(REDIRECT_URL)}`,
    ),
  ],
  ["redirect_url へ移す", "所属あり", `/auth/?${VALID_QUERY}`, redirectTo(REDIRECT_URL)],
  [
    "/auth/signup からも redirect_url へ移す",
    "所属あり",
    `/auth/signup?${VALID_QUERY}`,
    redirectTo(REDIRECT_URL),
  ],
  [
    "事業所の作成画面へ移し、sign_up_url は運ばない",
    "所属なし",
    `/auth/?${VALID_QUERY}&sign_up_url=${encodeURIComponent("http://auth.taimei-code.localhost:3100/welcome")}`,
    redirectTo(COMPANY_SIGNUP),
  ],
  [
    "招待の受諾画面へ移し、query と fragment を含む redirect_url を運ぶ",
    "所属あり",
    `/auth/?${INVITED_QUERY}`,
    redirectTo(ACCEPTANCE),
  ],
  ["招待の受諾画面へ移す", "所属なし", `/auth/?${INVITED_QUERY}`, redirectTo(ACCEPTANCE)],
];

describe("authEntryRedirect は認証済みの人を入口の画面から移し、ほかは SPA をそのまま返す", () => {
  it.each(rows)("%s (%s)", function* ([, visitor, path, expected]) {
    expect(yield* answered(path, yield* cookieFor(visitor))).toEqual([...expected]);
  });

  const entryTo = (redirectUrl: string) =>
    `/auth/?service_name=taimei&redirect_url=${encodeURIComponent(redirectUrl)}`;

  it("Hono の c.redirect は日本語を含む文字列の \\ を %5C に変えるが、検査を通った redirect_url は検査で読んだ URL のまま Location に入る", function* () {
    const [status, location] = yield* answered(
      entryTo("https://app.taimei-code.com\\@evil.com/あ"),
      yield* cookieFor("所属あり"),
    );

    expect([status, location]).toEqual([302, "https://app.taimei-code.com/@evil.com/%E3%81%82"]);
  });

  it("検査を通った redirect_url なら、どんな文字列でも、検査で読んだ URL への 302 になる", function* () {
    const cookie = yield* cookieFor("所属あり");
    const app = new Hono().use("/auth/*", authEntryRedirect);
    const moved = async (redirectUrl: string) => {
      const response = await app.request(entryTo(redirectUrl), {
        headers: { cookie: cookie ?? "" },
      });
      return [response.status, response.headers.get("location")];
    };
    const elsewhere: unknown[] = [];
    let allowed = 0;

    yield* Effect.promise(() =>
      eachSeedAsync(2_000, async (random) => {
        const redirectUrl = urlLike(random);
        if (!validateRedirectUrl(redirectUrl, "taimei")) return;
        allowed++;
        const [status, location] = await moved(redirectUrl);
        if (status !== 302 || location !== new URL(redirectUrl).href)
          elsewhere.push([redirectUrl, status, location]);
      }),
    );

    expect(elsewhere.slice(0, 5)).toEqual([]);
    expect(allowed).toBeGreaterThan(20);
  });

  it("session を読めない障害では 5xx にせず SPA を返し、Sentry に warning で送る", function* () {
    const cause = new Error("upstash down");

    const answer = yield* withSpy(
      () => spyOn(auth.api, "getSession").mockRejectedValue(cause),
      () => answered(`/auth/?${VALID_QUERY}`, SESSION_COOKIE_HEADER.cookie),
    );

    expect(answer).toEqual([...PASS]);
    expect(captured.map(([error, ctx]) => [error, ctx?.level, ctx?.tags])).toEqual([
      [cause, "warning", { handler: "authEntryRedirect" }],
    ]);
  });
});
