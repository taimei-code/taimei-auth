import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { MAGIC_LINK_EXPIRES_IN_SECONDS } from "../../magic-link-expiry";
import {
  CompanyId,
  MembershipAnswer,
  NotSignedIn,
  SessionAnswer,
} from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer, Schema } from "effect";
import { Hono } from "hono";
import type { UserRow } from "@/db/repositories/user";
import { CONTRACT_ENDPOINTS } from "../../__tests__/consumer-contract-samples";
import { dbTest, partial } from "../../__tests__/live-runner";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { createSessionFor } from "../../__tests__/session-helpers";
import { TestDb } from "../../__tests__/test-db";
import { MembershipRepo } from "../../membership/ports";
import { AuthApiError, DbError } from "../../errors";
import {
  authFailing,
  authLayer,
  type Membership,
  membershipRepoFailing,
  membershipRepoLayer,
  sessionOf,
  signedOut,
  userRepoLayer,
  userRowOf,
} from "../../membership/__tests__/test-layers";
import type { AppServices } from "../../runtime";
import { JSON_HEADERS } from "../client-facing-error";
import { listMembers } from "../../membership/list-members";
import { memberForTest } from "../../membership/__tests__/verified-for-test";
import { mountConsumerApi } from "../consumer-http-api";
import { runtimeServices } from "../request-http-api";

const { exceptions: captured } = recordSentry();
const dbCause = new Error("db timeout");

const SESSION_URL = CONTRACT_ENDPOINTS.session.path;
const CHECK_URL = CONTRACT_ENDPOINTS.checkMemberships.path;
const NO_STORE = "private, no-store";
const COOKIE = "__Secure-better-auth.session_token=consumer-session";
const COMPANY = CompanyId.make("cmp_0123456789abcdefghijklmn");
const OTHER_COMPANY = "cmp_other";
const UNKNOWN_COMPANY = "cmp_zzzzzzzzzzzzzzzzzzzzzzzz";
const PINNED_NOW = Date.parse("2026-06-01T00:00:00Z");
const SIGN_UP_WINDOW_MS = MAGIC_LINK_EXPIRES_IN_SECONDS * 1000;

const decodeSessionAnswer = Schema.decodeUnknownSync(SessionAnswer);
const decodeNotSignedIn = Schema.decodeUnknownSync(NotSignedIn);
const decodeMembershipAnswer = Schema.decodeUnknownSync(MembershipAnswer);

const appWith = <A extends AppServices>(overrides: Layer.Layer<A>): Hono => {
  const app = new Hono();
  mountConsumerApi(app, Layer.merge(runtimeServices(), overrides));
  return app;
};

const liveApp = (): Hono => {
  const app = new Hono();
  mountConsumerApi(app);
  return app;
};

const sessionOfUser = (user: UserRow) =>
  sessionOf(user.id, { revision: user.revision, email: user.email });

const cookieSignedIn = (user: UserRow, rows: Membership[]) =>
  Layer.mergeAll(
    authLayer((headers) => (headers.get("cookie") === COOKIE ? sessionOfUser(user) : null)),
    userRepoLayer([user]),
    membershipRepoLayer(rows),
  );

const OWNER_ROWS: Membership[] = [
  {
    userId: "u_owner",
    companyId: COMPANY,
    role: "OWNER",
    userName: "Olivia Owner",
    userEmail: "owner@example.com",
  },
  {
    userId: "u_member",
    companyId: COMPANY,
    role: "MEMBER",
    userName: "Mark Member",
    userEmail: "member@example.com",
  },
];

const ownerAt = (createdAt: Date): UserRow => ({
  ...userRowOf("u_owner", { lastUsedCompanyId: COMPANY }),
  name: "Olivia Owner",
  createdAt,
});

const getSession = (app: Hono, headers: Record<string, string> = { cookie: COOKIE }) =>
  Promise.resolve(app.request(SESSION_URL, { headers }));

const postCheck = (app: Hono, body: unknown) =>
  Promise.resolve(
    app.request(CHECK_URL, {
      method: CONTRACT_ENDPOINTS.checkMemberships.method,
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    }),
  );

const longAgo = new Date("2020-01-01T00:00:00Z");

beforeEach(() => {
  captured.length = 0;
});

describe("consumer の API の session", () => {
  afterEach(() => {
    spyOn(Date, "now").mockRestore();
  });

  test("cookie を送った利用者の user・現在の事業所・メンバー全員を、契約の SessionAnswer で返す", async () => {
    const app = appWith(cookieSignedIn(ownerAt(longAgo), OWNER_ROWS));
    const res = await getSession(app);

    expect(res.status).toBe(200);
    expect(decodeSessionAnswer(await res.json())).toEqual({
      user: { id: "u_owner", name: "Olivia Owner" },
      currentCompany: { companyId: COMPANY, role: "OWNER" },
      members: [
        { userId: "u_owner", name: "Olivia Owner", email: "owner@example.com", role: "OWNER" },
        { userId: "u_member", name: "Mark Member", email: "member@example.com", role: "MEMBER" },
      ],
      justSignedUp: false,
    });
  });

  test("契約に無い field (email・emailVerified・session など) を user に載せない", async () => {
    const app = appWith(cookieSignedIn(ownerAt(longAgo), OWNER_ROWS));
    const body = (await (await getSession(app)).json()) as { user: object };

    expect(Object.keys(body).sort()).toEqual(["currentCompany", "justSignedUp", "members", "user"]);
    expect(Object.keys(body.user).sort()).toEqual(["id", "name"]);
  });

  test("現在の事業所が無い利用者は、currentCompany が null で members が空", async () => {
    const user = { ...userRowOf("u_owner"), createdAt: longAgo };
    const res = await getSession(appWith(cookieSignedIn(user, OWNER_ROWS)));

    expect(res.status).toBe(200);
    expect(decodeSessionAnswer(await res.json())).toMatchObject({
      currentCompany: null,
      members: [],
    });
  });

  test.each([
    ["作ってから期限の 1 ミリ秒前", SIGN_UP_WINDOW_MS - 1, true],
    ["作ってから期限ちょうど", SIGN_UP_WINDOW_MS, false],
    ["作ってから期限の 1 ミリ秒後", SIGN_UP_WINDOW_MS + 1, false],
    ["作った直後", 0, true],
  ])("justSignedUp: %s", async (_, elapsedMs, expected) => {
    spyOn(Date, "now").mockReturnValue(PINNED_NOW);
    const user = ownerAt(new Date(PINNED_NOW - elapsedMs));
    const res = await getSession(appWith(cookieSignedIn(user, OWNER_ROWS)));

    expect(decodeSessionAnswer(await res.json()).justSignedUp).toBe(expected);
  });

  test("現在の事業所として覚えている事業所から外れた利用者は、currentCompany が null で members が空", async () => {
    const rowsWithoutOwner = OWNER_ROWS.filter((row) => row.userId !== "u_owner");
    const res = await getSession(appWith(cookieSignedIn(ownerAt(longAgo), rowsWithoutOwner)));

    expect(res.status).toBe(200);
    expect(decodeSessionAnswer(await res.json())).toMatchObject({
      currentCompany: null,
      members: [],
    });
  });

  test("cookie が無い request は 401 NotSignedIn", async () => {
    const res = await getSession(appWith(cookieSignedIn(ownerAt(longAgo), OWNER_ROWS)), {});

    expect(res.status).toBe(401);
    expect(decodeNotSignedIn(await res.json())._tag).toBe("NotSignedIn");
  });

  test("session が無い・user が削除済み・revision が古い、のどれも一覧を読まずに 401 NotSignedIn", async () => {
    const user = ownerAt(longAgo);
    const outdated = authLayer(() => sessionOf(user.id, { revision: user.revision + 1 }));
    const deleted = authLayer(() => sessionOfUser(user));
    const unreadable = membershipRepoFailing(new Error("must not be read"));
    const layers = [
      Layer.mergeAll(signedOut(), unreadable),
      Layer.mergeAll(deleted, userRepoLayer([]), unreadable),
      Layer.mergeAll(outdated, userRepoLayer([user]), unreadable),
    ];

    const seen = await Promise.all(
      layers.map(async (layer) => {
        const res = await getSession(appWith(layer));
        return [res.status, decodeNotSignedIn(await res.json())._tag];
      }),
    );

    expect(seen).toEqual([
      [401, "NotSignedIn"],
      [401, "NotSignedIn"],
      [401, "NotSignedIn"],
    ]);
  });

  test("revision が古い session を消せなかった記録は、cause と warning の level と consumerApiSession の名前で Sentry に届く", async () => {
    const user = ownerAt(longAgo);
    const signOutCause = new Error("sign out failed");
    const layer = Layer.mergeAll(
      authLayer(
        () => sessionOf(user.id, { revision: user.revision + 1 }),
        () => Effect.fail(new AuthApiError({ cause: signOutCause })),
      ),
      userRepoLayer([user]),
      membershipRepoLayer([]),
    );

    const res = await getSession(appWith(layer));

    expect(res.status).toBe(401);
    expect(captured.map(([error, ctx]) => [error, ctx?.level, ctx?.tags?.handler])).toEqual([
      [signOutCause, "warning", "consumerApiSession"],
    ]);
  });

  test("better-auth の getSession が失敗したら、Cache-Control 付きの 500 で、consumerApi の名前と cause が Sentry に届く", async () => {
    const authCause = new Error("auth down");
    const layer = Layer.mergeAll(
      authFailing(authCause),
      userRepoLayer([]),
      membershipRepoLayer([]),
    );

    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await getSession(appWith(layer));

      expect([res.status, res.headers.get("cache-control")]).toEqual([500, NO_STORE]);
      expect(captured.map(([error, ctx]) => [error, ctx?.tags?.handler])).toEqual([
        [authCause, "consumerApi"],
      ]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("複数の事業所に所属する利用者には、現在の事業所の role とメンバーだけを返し、空の name はそのまま返す", async () => {
    const rows: Membership[] = [
      {
        userId: "u_owner",
        companyId: COMPANY,
        role: "ADMIN",
        userName: "Olivia Owner",
        userEmail: "owner@example.com",
      },
      {
        userId: "u_owner",
        companyId: OTHER_COMPANY,
        role: "OWNER",
        userName: "Olivia Owner",
        userEmail: "owner@example.com",
      },
      {
        userId: "u_blank",
        companyId: COMPANY,
        role: "MEMBER",
        userName: "",
        userEmail: "blank@example.com",
      },
      {
        userId: "u_elsewhere",
        companyId: OTHER_COMPANY,
        role: "MEMBER",
        userName: "Else Where",
        userEmail: "else@example.com",
      },
    ];

    const res = await getSession(appWith(cookieSignedIn(ownerAt(longAgo), rows)));

    expect(res.status).toBe(200);
    expect(decodeSessionAnswer(await res.json())).toMatchObject({
      currentCompany: { companyId: COMPANY, role: "ADMIN" },
      members: [
        { userId: "u_owner", name: "Olivia Owner", email: "owner@example.com", role: "ADMIN" },
        { userId: "u_blank", name: "", email: "blank@example.com", role: "MEMBER" },
      ],
    });
  });

  test("成功 (200) と NotSignedIn (401) のどちらにも Cache-Control: private, no-store を付ける", async () => {
    const signedInApp = appWith(cookieSignedIn(ownerAt(longAgo), OWNER_ROWS));
    const ok = await getSession(signedInApp);
    const rejected = await getSession(signedInApp, {});

    expect([ok.status, ok.headers.get("cache-control")]).toEqual([200, NO_STORE]);
    expect([rejected.status, rejected.headers.get("cache-control")]).toEqual([401, NO_STORE]);
  });

  test("DB の失敗は Cache-Control 付きの 500 で、consumerApi の名前と cause が warning level で Sentry に届く", async () => {
    const user = ownerAt(longAgo);
    const layer = Layer.mergeAll(
      authLayer(() => sessionOfUser(user)),
      userRepoLayer([user]),
      membershipRepoFailing(dbCause),
    );

    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await getSession(appWith(layer));

      expect([res.status, res.headers.get("cache-control")]).toEqual([500, NO_STORE]);
      expect(captured.map(([error, ctx]) => [error, ctx?.level, ctx?.tags?.handler])).toEqual([
        [dbCause, "warning", "consumerApi"],
      ]);
    } finally {
      consoleError.mockRestore();
    }
  });
});

describe("consumer の API の session (実 DB)", () => {
  const { run, cleanup } = dbTest("consumer-session-");
  beforeEach(cleanup);
  afterAll(cleanup);

  const dbApp = (userId: string) =>
    appWith(authLayer(() => sessionOf(userId, { id: `consumer-session-s-${userId}` })));

  test("実 DB の join で引いた名前・メールアドレス・role を返し、メンバーの並びは画面のメンバーの一覧と同じ", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const co = yield* db.seedCompany("same-order");
        const other = yield* db.seedCompany("other");
        const late = yield* db.seedUser("late", { lastUsedCompanyId: co });
        const early = yield* db.seedUser("early");
        const elsewhere = yield* db.seedUser("elsewhere");
        yield* db.seedMembership(late.id, co, "MEMBER", new Date("2026-02-01T00:00:00Z"));
        yield* db.seedMembership(early.id, co, "OWNER", new Date("2026-01-01T00:00:00Z"));
        yield* db.seedMembership(elsewhere.id, other, "OWNER");

        const res = yield* Effect.promise(() => getSession(dbApp(late.id)));
        const onScreen = yield* listMembers(memberForTest(late.id, co, "MEMBER"));
        const answer = decodeSessionAnswer(yield* Effect.promise(() => res.json()));

        expect(res.status).toBe(200);
        expect(answer.currentCompany).toEqual({ companyId: CompanyId.make(co), role: "MEMBER" });
        expect(answer.members).toEqual([
          { userId: early.id, name: "User early", email: early.email, role: "OWNER" },
          { userId: late.id, name: "User late", email: late.email, role: "MEMBER" },
        ]);
        expect(answer.members.map((m) => m.userId)).toEqual(onScreen.map((m) => m.userId));
      }),
    ));

  test("現在の事業所が削除済みなら、所属の記録が残っていても currentCompany が null で members が空", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const deleted = yield* db.seedCompany("deleted");
        const user = yield* db.seedUser("deleted-current", { lastUsedCompanyId: deleted });
        yield* db.seedMembership(user.id, deleted, "OWNER");
        yield* db.markCompanyDeleted(deleted);

        const res = yield* Effect.promise(() => getSession(dbApp(user.id)));

        expect(res.status).toBe(200);
        expect(decodeSessionAnswer(yield* Effect.promise(() => res.json()))).toMatchObject({
          currentCompany: null,
          members: [],
        });
      }),
    ));

  test("実際の better-auth の session cookie で、session が 200 を返す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const co = yield* db.seedCompany("real-cookie");
        const user = yield* db.seedUser("real-cookie", { lastUsedCompanyId: co });
        yield* db.seedMembership(user.id, co, "ADMIN");
        const { headers } = yield* createSessionFor(user.id);

        const res = yield* Effect.promise(() =>
          getSession(liveApp(), { cookie: headers.get("cookie") ?? "" }),
        );

        expect(res.status).toBe(200);
        expect(decodeSessionAnswer(yield* Effect.promise(() => res.json()))).toMatchObject({
          user: { id: user.id },
          currentCompany: { companyId: co, role: "ADMIN" },
        });
      }),
    ));
});

describe("consumer の API の checkMemberships", () => {
  const prefix = "consumer-api-";
  const { run, cleanup } = dbTest(prefix);
  beforeEach(cleanup);
  afterAll(cleanup);

  test("DB の失敗は Cache-Control 付きの 500 で、consumerApi の名前で Sentry に届く", async () => {
    const failingMemberships = Layer.succeed(
      MembershipRepo,
      partial<MembershipRepo["Service"]>({
        findMembershipsSeenWithCompany: () => Effect.fail(new DbError({ cause: dbCause })),
      }),
    );

    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await postCheck(appWith(failingMemberships), { companyId: COMPANY, userIds: [] });

      expect([res.status, res.headers.get("cache-control")]).toEqual([500, NO_STORE]);
      expect(captured.map(([error, ctx]) => [error, ctx?.tags?.handler])).toEqual([
        [dbCause, "consumerApi"],
      ]);
    } finally {
      consoleError.mockRestore();
    }
  });

  test("使える事業所では、渡した人のうち所属する人だけを Active で返す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const companyId = CompanyId.make(yield* db.seedCompany("active"));
        const member = yield* db.seedUser("member");
        const outsider = yield* db.seedUser("outsider");
        yield* db.seedMembership(member.id, companyId, "MEMBER");

        const res = yield* Effect.promise(() =>
          postCheck(liveApp(), { companyId, userIds: [member.id, outsider.id] }),
        );

        expect(res.status).toBe(200);
        expect(decodeMembershipAnswer(yield* Effect.promise(() => res.json()))).toEqual({
          _tag: "Active",
          memberUserIds: [member.id],
        });
      }),
    ));

  test("別の事業所だけに所属する人は、Active の memberUserIds に入らない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const own = CompanyId.make(yield* db.seedCompany("own"));
        const other = yield* db.seedCompany("other");
        const member = yield* db.seedUser("own-member");
        const elsewhere = yield* db.seedUser("elsewhere");
        yield* db.seedMembership(member.id, own, "OWNER");
        yield* db.seedMembership(elsewhere.id, other, "OWNER");

        const res = yield* Effect.promise(() =>
          postCheck(liveApp(), { companyId: own, userIds: [member.id, elsewhere.id] }),
        );

        expect(decodeMembershipAnswer(yield* Effect.promise(() => res.json()))).toEqual({
          _tag: "Active",
          memberUserIds: [member.id],
        });
      }),
    ));

  test("userIds が空でも、使える事業所は Active で memberUserIds が空", () =>
    run(
      Effect.gen(function* () {
        const companyId = CompanyId.make(yield* TestDb.use((db) => db.seedCompany("empty")));

        const res = yield* Effect.promise(() => postCheck(liveApp(), { companyId, userIds: [] }));

        expect([
          res.status,
          decodeMembershipAnswer(yield* Effect.promise(() => res.json())),
        ]).toEqual([200, { _tag: "Active", memberUserIds: [] }]);
      }),
    ));

  test("userIds は 1000 件と 64 文字の user id まで受け、65 文字の user id は 400", async () => {
    const app = liveApp();
    const accepted = await postCheck(app, {
      companyId: UNKNOWN_COMPANY,
      userIds: Array.from({ length: 1000 }, (_, i) => `${prefix}u${i}`),
    });
    const longest = await postCheck(app, { companyId: UNKNOWN_COMPANY, userIds: ["u".repeat(64)] });
    const tooLong = await postCheck(app, { companyId: UNKNOWN_COMPANY, userIds: ["u".repeat(65)] });

    expect([accepted.status, longest.status, tooLong.status]).toEqual([200, 200, 400]);
  });

  test("削除済みの事業所は Deleted で、記録の無い事業所は NotFound", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const deletedId = CompanyId.make(yield* db.seedCompany("deleted"));
        const member = yield* db.seedUser("deleted-member");
        yield* db.seedMembership(member.id, deletedId, "OWNER");
        yield* db.markCompanyDeleted(deletedId);

        const app = liveApp();
        const answers = yield* Effect.promise(() =>
          Promise.all(
            [deletedId, UNKNOWN_COMPANY].map(async (companyId) => {
              const res = await postCheck(app, { companyId, userIds: [member.id] });
              return [res.status, decodeMembershipAnswer(await res.json())] as const;
            }),
          ),
        );

        expect(answers).toEqual([
          [200, { _tag: "Deleted" }],
          [200, { _tag: "NotFound" }],
        ]);
      }),
    ));

  test("形に合わない companyId・userIds は 400", async () => {
    const app = liveApp();
    const statuses = await Promise.all(
      [
        { companyId: "not-a-company-id", userIds: [] },
        { companyId: COMPANY, userIds: [""] },
        { companyId: COMPANY, userIds: Array.from({ length: 1001 }, (_, i) => `u${i}`) },
      ].map(async (body) => (await postCheck(app, body)).status),
    );

    expect(statuses).toEqual([400, 400, 400]);
  });

  test("成功 (200) と形の誤り (400) のどちらにも Cache-Control: private, no-store を付ける", async () => {
    const app = liveApp();
    const ok = await postCheck(app, { companyId: UNKNOWN_COMPANY, userIds: [] });
    const invalid = await postCheck(app, { companyId: "not-a-company-id", userIds: [] });

    expect([ok.status, ok.headers.get("cache-control")]).toEqual([200, NO_STORE]);
    expect([invalid.status, invalid.headers.get("cache-control")]).toEqual([400, NO_STORE]);
  });
});

describe("契約に無い path と method", () => {
  test("契約の method 以外の request は handler に届かない", async () => {
    const app = liveApp();
    const statuses = await Promise.all([
      Promise.resolve(app.request(CHECK_URL)).then((res) => res.status),
      Promise.resolve(app.request(SESSION_URL, { method: "POST" })).then((res) => res.status),
      Promise.resolve(app.request("/consumer-api/other")).then((res) => res.status),
    ]);

    expect(statuses).toEqual([404, 404, 404]);
  });
});
