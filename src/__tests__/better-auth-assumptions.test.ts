import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { auth } from "../auth";
import { AuthApi } from "../auth-service";
import { CLIENT_IP_HEADER } from "../client-ip";
import { sessionCookieOf } from "../session-cookie";
import { UnknownRecord } from "./config-invariant-helpers";
import { dbTest } from "./live-runner";
import {
  ageStoredSession,
  browserCookieHeaders,
  createSessionCookieNotationsFor,
  createSessionFor,
  followMagicLink,
  loginWithMagicLink,
  requestMagicLink,
  sessionUserIdOf,
} from "./session-helpers";
import { TestDb } from "./test-db";
import { betterAuthKeyOf, testKvStore } from "./test-ttl-store";

const P = "better-auth-assumptions-test-";
const { run, cleanup } = dbTest(P);

const CALLBACK = "http://localhost:3100/account";

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;

const decodeStored = Schema.decodeUnknownSync(Schema.fromJsonString(UnknownRecord));
const decodeSessionEnvelope = Schema.decodeUnknownSync(Schema.Struct({ session: UnknownRecord }));
const decodeSessionTimes = Schema.decodeUnknownSync(
  Schema.Struct({ createdAt: Schema.String, updatedAt: Schema.String, expiresAt: Schema.String }),
);

const storedSessionTimes = (token: string) =>
  Effect.sync(() =>
    decodeSessionTimes(
      decodeSessionEnvelope(decodeStored(testKvStore.get(betterAuthKeyOf(token)) ?? "null"))
        .session,
    ),
  );

const issuedTwoDaysAgo = (token: string) =>
  Effect.sync(() => {
    const key = betterAuthKeyOf(token);
    const stored = decodeStored(testKvStore.get(key) ?? "null");
    const { session } = decodeSessionEnvelope(stored);
    const times = decodeSessionTimes(session);
    const shift = (iso: string) => new Date(Date.parse(iso) - TWO_DAYS_MS).toISOString();
    const aged = {
      ...stored,
      session: {
        ...session,
        createdAt: shift(times.createdAt),
        updatedAt: shift(times.updatedAt),
        expiresAt: shift(times.expiresAt),
      },
    };
    testKvStore.set(key, JSON.stringify(aged), 60 * 60);
  });

describe("better-auth の既定に頼らず、auth の設定が前提を言い切る", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("better-auth は NODE_ENV=production の時だけ rateLimit を既定で有効にするので、無効を明示する (Magic Link の制限は自前の試行枠が持つ)", async () => {
    expect((await auth.$context).rateLimit.enabled).toBe(false);
  });

  test("session の IP は client が送る x-forwarded-for でなく、入口が決めた IP の header から取る", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("ip"));
        const link = yield* requestMagicLink({ email: user.email, callbackURL: CALLBACK });
        const { response: login } = yield* followMagicLink(link, {
          "x-forwarded-for": "203.0.113.9",
          [CLIENT_IP_HEADER]: "198.51.100.7",
        });

        const session = yield* Effect.promise(() =>
          auth.api.getSession({ headers: browserCookieHeaders(login) }),
        );
        expect(session?.session.ipAddress).toBe("198.51.100.7");
      }),
    ));

  test("better-auth がログインで発行した session cookie を、session cookie の helper が読める", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("cookie"));
        const { response: login } = yield* loginWithMagicLink({
          email: user.email,
          callbackURL: CALLBACK,
        });

        expect(sessionCookieOf(browserCookieHeaders(login))).toBeString();
      }),
    ));

  test("better-auth は session cookie の値を、そのまま、percent-encode、前後を引用符で囲んだ表記のどれで受けても、同じ id の session を引く。id は session ごとに違い、session token とも違う (試行枠の主体は、この id から作る)", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("notation"));
        const sessionOf = (cookie: string) =>
          Effect.promise(() => auth.api.getSession({ headers: new Headers({ cookie }) })).pipe(
            Effect.map((resolved) => resolved?.session),
          );

        const notated = yield* Effect.forEach(
          Object.values(yield* createSessionCookieNotationsFor(user.id)),
          sessionOf,
        );
        const another = yield* sessionOf((yield* createSessionCookieNotationsFor(user.id)).plain);

        const [first] = notated;
        expect(first?.id).toBeString();
        expect(notated.map((session) => session?.id)).toEqual([first?.id, first?.id, first?.id]);
        expect(another?.id).not.toBe(first?.id);
        expect(first?.id).not.toBe(first?.token);
      }),
    ));

  test.each([
    ["自前の key", () => "rate-limit:magic-link:ip:203.0.113.9"],
    ["利用者ごとの session の一覧の key", (userId: string) => `active-sessions-${userId}`],
    ["利用者ごとの失効の時刻の key", (userId: string) => `revoked-sessions-before-${userId}`],
  ])("ログイン中の利用者が session token でない %s の失効を求めても、500 にせず何も消さない", (_, tokenOf) =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("revoke"));
        const { headers } = yield* createSessionFor(user.id);
        headers.set("content-type", "application/json");

        const response = yield* Effect.promise(() =>
          auth.handler(
            new Request("http://localhost:3100/api/auth/revoke-session", {
              method: "POST",
              headers,
              body: JSON.stringify({ token: tokenOf(user.id) }),
            }),
          ),
        );
        const session = yield* Effect.promise(() => auth.api.getSession({ headers }));

        expect(response.status).toBe(200);
        expect(session?.user.id).toBe(user.id);
      }),
    ));
  test("ログイン中の利用者は、自分の別の session を session token で失効できる", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("revoke-own"));
        const { headers } = yield* createSessionFor(user.id);
        const other = yield* createSessionFor(user.id);
        headers.set("content-type", "application/json");

        const response = yield* Effect.promise(() =>
          auth.handler(
            new Request("http://localhost:3100/api/auth/revoke-session", {
              method: "POST",
              headers,
              body: JSON.stringify({ token: other.token }),
            }),
          ),
        );
        const revoked = yield* Effect.promise(() =>
          auth.api.getSession({ headers: other.headers }),
        );

        expect(response.status).toBe(200);
        expect(revoked).toBeNull();
      }),
    ));

  test("利用者の session をすべて消すと、消し残した session も失効の時刻で無効になり、その後に作った session は有効である", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("revoked-before"));
        const before = yield* createSessionFor(user.id);
        const key = betterAuthKeyOf(before.token);
        const stored = testKvStore.get(key) ?? "";
        yield* Effect.promise(() => Bun.sleep(2));

        yield* AuthApi.use((authApi) => authApi.deleteUserSessions(user.id));
        testKvStore.set(key, stored, 60 * 60);
        const after = yield* createSessionFor(user.id);

        expect(testKvStore.get(betterAuthKeyOf(`revoked-sessions-before-${user.id}`))).toMatch(
          /^\d+$/,
        );
        expect(yield* sessionUserIdOf(before.headers)).toBeUndefined();
        expect(yield* sessionUserIdOf(after.headers)).toBe(user.id);
      }),
    ));

  test("ほかの session だけを失効させる時は失効の時刻を書かず、今の session は有効のままにする", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("revoke-others"));
        const current = yield* createSessionFor(user.id);
        const other = yield* createSessionFor(user.id);

        yield* AuthApi.use((authApi) => authApi.revokeOtherSessions(current.headers));

        expect(testKvStore.get(betterAuthKeyOf(`revoked-sessions-before-${user.id}`))).toBeNull();
        expect(yield* sessionUserIdOf(other.headers)).toBeUndefined();
        expect(yield* sessionUserIdOf(current.headers)).toBe(user.id);
      }),
    ));

  test("better-auth は session を延長しても createdAt を変えない (再認証の時間窓は createdAt から数える)", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("extend-created-at"));
        const { token, headers } = yield* createSessionFor(user.id);
        yield* issuedTwoDaysAgo(token);
        const before = yield* storedSessionTimes(token);

        const response = yield* Effect.promise(() =>
          auth.handler(new Request("http://localhost:3100/api/auth/get-session", { headers })),
        );
        const after = yield* storedSessionTimes(token);

        expect(response.status).toBe(200);
        expect(after.updatedAt).not.toBe(before.updatedAt);
        expect(after.createdAt).toBe(before.createdAt);
      }),
    ));

  test("better-auth の update-session は、利用者が送った createdAt を更新の対象から外して拒み、session を書き換えない (再認証の時間窓を利用者が延ばせない)", () =>
    run(
      Effect.gen(function* () {
        const user = yield* TestDb.use((db) => db.seedUser("update-created-at"));
        const { token, headers } = yield* createSessionFor(user.id);
        yield* ageStoredSession(token, { sinceCreatedMs: TWO_DAYS_MS });
        const before = yield* storedSessionTimes(token);
        headers.set("content-type", "application/json");

        const response = yield* Effect.promise(() =>
          auth.handler(
            new Request("http://localhost:3100/api/auth/update-session", {
              method: "POST",
              headers,
              body: JSON.stringify({ createdAt: new Date().toISOString() }),
            }),
          ),
        );
        const after = yield* storedSessionTimes(token);

        expect(response.status).toBe(400);
        expect(yield* Effect.promise(() => response.json())).toMatchObject({
          message: "No fields to update",
        });
        expect(after.createdAt).toBe(before.createdAt);
      }),
    ));
});
