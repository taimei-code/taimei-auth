import { describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { decodeStoredSession } from "../../testing/session-age";
import { auth } from "../auth";
import { AuthApi } from "../auth-service";
import { CLIENT_IP_HEADER } from "../client-ip";
import { checkSession } from "../session-check";
import { dbSuite } from "./scenario";
import {
  ageStoredSession,
  browserCookieHeaders,
  createSessionCookieNotationsFor,
  createSessionFor,
  followMagicLink,
  issuedSessionSetCookies,
  loginWithMagicLink,
  requestMagicLink,
  sessionUserIdOf,
  setCookieValue,
} from "./session-helpers";
import { seedUser } from "./test-db";
import { betterAuthKeyOf, testKvStore } from "./test-ttl-store";

const { it } = dbSuite("better-auth-assumptions-test-");

const CALLBACK = "http://localhost:3100/account";
const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

const signedInUser = Effect.fnUntraced(function* (name: string) {
  const user = yield* seedUser(name);
  return { user, ...(yield* createSessionFor(user.id)) };
});

const sessionFor = (headers: Headers) =>
  Effect.promise(() => auth.api.getSession({ headers })).pipe(
    Effect.map((resolved) => resolved?.session),
  );

const callAuth = (path: string, headers: Headers, body?: unknown) => {
  const url = `http://localhost:3100/api/auth/${path}`;
  const sent = new Headers(headers);
  sent.set("content-type", "application/json");
  return Effect.promise(() =>
    auth.handler(
      new Request(
        url,
        body === undefined
          ? { headers: sent }
          : { method: "POST", headers: sent, body: JSON.stringify(body) },
      ),
    ),
  );
};

const storedSession = (token: string) =>
  Effect.map(
    decodeStoredSession(testKvStore.get(betterAuthKeyOf(token))),
    (stored) => stored.session,
  );

const decodeSessionTimes = Schema.decodeUnknownSync(
  Schema.Struct({ createdAt: Schema.String, updatedAt: Schema.String, expiresAt: Schema.String }),
);

const issuedTwoDaysAgo = Effect.fnUntraced(function* (token: string) {
  const key = betterAuthKeyOf(token);
  const stored = yield* decodeStoredSession(testKvStore.get(key));
  const { createdAt, updatedAt, expiresAt } = decodeSessionTimes(stored.session);
  const shift = (iso: string) => new Date(Date.parse(iso) - TWO_DAYS_MS).toISOString();
  const session = {
    ...stored.session,
    createdAt: shift(createdAt),
    updatedAt: shift(updatedAt),
    expiresAt: shift(expiresAt),
  };
  testKvStore.set(key, JSON.stringify({ ...stored, session }), 60 * 60);
});

const revocationKeyOf = (userId: string) => betterAuthKeyOf(`revoked-sessions-before-${userId}`);

describe("better-auth の既定に頼らず、auth の設定が前提を言い切る", () => {
  test("better-auth は NODE_ENV=production の時だけ rateLimit を既定で有効にするので、無効を明示する (Magic Link の制限は自前の試行枠が持つ)", async () => {
    expect((await auth.$context).rateLimit.enabled).toBe(false);
  });

  it("session の IP は client が送る x-forwarded-for でなく、入口が決めた IP の header から取る", function* () {
    const user = yield* seedUser("ip");
    const link = yield* requestMagicLink({ email: user.email, callbackURL: CALLBACK });
    const { response } = yield* followMagicLink(link, {
      "x-forwarded-for": "203.0.113.9",
      [CLIENT_IP_HEADER]: "198.51.100.7",
    });

    expect((yield* sessionFor(browserCookieHeaders(response)))?.ipAddress).toBe("198.51.100.7");
  });

  it("better-auth は session cookie の値を、そのまま、percent-encode、前後を引用符で囲んだ表記のどれで受けても、同じ id の session を引く。id は session ごとに違い、session token とも違う (試行枠の主体は、この id から作る)", function* () {
    const user = yield* seedUser("notation");
    const sessionIn = (cookie: string) => sessionFor(new Headers({ cookie }));
    const notations = yield* createSessionCookieNotationsFor(user.id);

    const notated = yield* Effect.forEach(Object.values(notations), sessionIn);
    const another = yield* sessionIn((yield* createSessionCookieNotationsFor(user.id)).plain);

    const [first] = notated;
    expect(first?.id).toBeString();
    expect(notated.map((session) => session?.id)).toEqual([first?.id, first?.id, first?.id]);
    expect(another?.id).not.toBe(first?.id);
    expect(first?.id).not.toBe(first?.token);
  });

  it.each([
    ["自前の key", () => "rate-limit:magic-link:ip:203.0.113.9"],
    ["利用者ごとの session の一覧の key", (userId: string) => `active-sessions-${userId}`],
    ["利用者ごとの失効の時刻の key", (userId: string) => `revoked-sessions-before-${userId}`],
  ])("ログイン中の利用者が session token でない %s の失効を求めても、500 にせず何も消さない", function* ([
    ,
    tokenOf,
  ]) {
    const { user, headers } = yield* signedInUser("revoke");

    const response = yield* callAuth("revoke-session", headers, { token: tokenOf(user.id) });

    expect(response.status).toBe(200);
    expect(yield* sessionUserIdOf(headers)).toBe(user.id);
  });

  it("ログイン中の利用者は、自分の別の session を session token で失効できる", function* () {
    const { user, headers } = yield* signedInUser("revoke-own");
    const other = yield* createSessionFor(user.id);

    const response = yield* callAuth("revoke-session", headers, { token: other.token });

    expect(response.status).toBe(200);
    expect(yield* sessionUserIdOf(other.headers)).toBeUndefined();
  });

  it("利用者の session をすべて消すと、消し残した session も失効の時刻で無効になり、その後に作った session は有効である", function* () {
    const { user, ...before } = yield* signedInUser("revoked-before");
    const key = betterAuthKeyOf(before.token);
    const stored = testKvStore.get(key) ?? "";
    yield* Effect.promise(() => Bun.sleep(2));

    yield* AuthApi.use((authApi) => authApi.deleteUserSessions(user.id));
    testKvStore.set(key, stored, 60 * 60);
    const after = yield* createSessionFor(user.id);

    expect(testKvStore.get(revocationKeyOf(user.id))).toMatch(/^\d+$/);
    expect(yield* sessionUserIdOf(before.headers)).toBeUndefined();
    expect(yield* sessionUserIdOf(after.headers)).toBe(user.id);
  });

  it("ほかの session だけを失効させる時は失効の時刻を書かず、今の session は有効のままにする", function* () {
    const { user, ...current } = yield* signedInUser("revoke-others");
    const other = yield* createSessionFor(user.id);

    yield* AuthApi.use((authApi) => authApi.revokeOtherSessions(current.headers));

    expect(testKvStore.get(revocationKeyOf(user.id))).toBeNull();
    expect(yield* sessionUserIdOf(other.headers)).toBeUndefined();
    expect(yield* sessionUserIdOf(current.headers)).toBe(user.id);
  });

  it("session の判定は cookieCache を使わず毎回 TTL store を見るので、消した session はログインで受け取った cookie をすべて送っても直後から無いとみなす", function* () {
    const user = yield* seedUser("revoked");
    const login = yield* loginWithMagicLink({ email: user.email, callbackURL: CALLBACK });
    const headers = browserCookieHeaders(login.response);
    const [sessionCookie] = yield* issuedSessionSetCookies(login.response.headers);
    const token = setCookieValue(sessionCookie).split(".")[0];
    expect((yield* checkSession(headers))._tag).toBe("Active");

    yield* AuthApi.use((authApi) => authApi.deleteSession(token));

    expect((yield* checkSession(headers))._tag).toBe("NoSession");
  });

  it("2 つのうち 1 つの session を消すと、session の一覧に項目が残っても、消していない session だけが出る", function* () {
    const { user, token: kept } = yield* signedInUser("list-delete");
    const removed = yield* createSessionFor(user.id);

    const listed = yield* Effect.promise(async () => {
      const context = await auth.$context;
      await context.internalAdapter.deleteSession(removed.token);
      return context.internalAdapter.listSessions(user.id);
    });

    expect(listed.map(({ token }) => token)).toEqual([kept]);
  });

  it("作成から 2 日経った session でも list-sessions は 200 を返す (password が無く再認証できないので freshAge を 0 にしている。0 でないと SESSION_NOT_FRESH になる)", function* () {
    const { token, headers } = yield* signedInUser("fresh-age");
    yield* ageStoredSession(token, { sinceCreatedMs: TWO_DAYS_MS });

    expect((yield* callAuth("list-sessions", headers)).status).toBe(200);
  });

  it("better-auth は session を延長しても createdAt を変えない (再認証の時間窓は createdAt から数える)", function* () {
    const { token, headers } = yield* signedInUser("extend-created-at");
    yield* issuedTwoDaysAgo(token);
    const before = yield* storedSession(token);

    const response = yield* callAuth("get-session", headers);
    const after = yield* storedSession(token);

    expect(response.status).toBe(200);
    expect(after.updatedAt).not.toBe(before.updatedAt);
    expect(after.createdAt).toBe(before.createdAt);
  });

  it("better-auth の update-session は、利用者が送った createdAt を更新の対象から外して拒み、session を書き換えない (再認証の時間窓を利用者が延ばせない)", function* () {
    const { token, headers } = yield* signedInUser("update-created-at");
    yield* ageStoredSession(token, { sinceCreatedMs: TWO_DAYS_MS });
    const before = yield* storedSession(token);

    const response = yield* callAuth("update-session", headers, {
      createdAt: new Date().toISOString(),
    });

    expect(response.status).toBe(400);
    expect(yield* Effect.promise(() => response.json())).toMatchObject({
      message: "No fields to update",
    });
    expect((yield* storedSession(token)).createdAt).toBe(before.createdAt);
  });
});
