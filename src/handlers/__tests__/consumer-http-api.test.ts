import { describe, expect, spyOn, test } from "bun:test";
import { CompanyId } from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer } from "effect";
import { Hono } from "hono";
import type { UserRow } from "@/db/repositories/user";
import { CONTRACT_ENDPOINTS } from "../../__tests__/consumer-contract-samples";
import { partial } from "../../__tests__/live-runner";
import { dbSuite } from "../../__tests__/scenario";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { createSessionFor } from "../../__tests__/session-helpers";
import { TestDb } from "../../__tests__/test-db";
import { DbError } from "../../errors";
import { MAGIC_LINK_EXPIRES_IN_SECONDS } from "../../magic-link-expiry";
import { listMembers } from "../../membership/list-members";
import { MembershipRepo } from "../../repositories";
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
import { memberForTest } from "../../membership/__tests__/verified-for-test";
import type { AppServices } from "../../runtime";
import { JSON_HEADERS } from "../client-facing-error";
import { mountConsumerApi } from "../consumer-http-api";
import { runtimeServices } from "../request-http-api";

const { exceptions: captured } = recordSentry();
const SESSION_URL = CONTRACT_ENDPOINTS.session.path;
const CHECK_URL = CONTRACT_ENDPOINTS.checkMemberships.path;
const NO_STORE = "private, no-store";
const COOKIE = "__Secure-better-auth.session_token=consumer-session";
const COMPANY = CompanyId.make("cmp_0123456789abcdefghijklmn");
const UNKNOWN_COMPANY = "cmp_zzzzzzzzzzzzzzzzzzzzzzzz";
const SIGN_UP_WINDOW_MS = MAGIC_LINK_EXPIRES_IN_SECONDS * 1000;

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

const getSession = async (app: Hono, headers: Record<string, string> = { cookie: COOKIE }) =>
  app.request(SESSION_URL, { headers });

const postCheck = async (app: Hono, body: unknown) =>
  app.request(CHECK_URL, {
    method: CONTRACT_ENDPOINTS.checkMemberships.method,
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  });

const answered = async (response: Promise<Response>) => {
  const res = await response;
  return [res.status, await res.json<unknown>()] as const;
};

const sessionOfUser = (user: UserRow) =>
  sessionOf(user.id, { revision: user.revision, email: user.email });

const cookieSignedIn = (user: UserRow, rows: Membership[]) =>
  Layer.mergeAll(
    authLayer((headers) => (headers.get("cookie") === COOKIE ? sessionOfUser(user) : null)),
    userRepoLayer([user]),
    membershipRepoLayer(rows),
  );

const rowOf = (
  userId: string,
  role: Membership["role"],
  userName: string,
  companyId: string = COMPANY,
) => ({
  userId,
  companyId,
  role,
  userName,
  userEmail: `${userId}@example.com`,
});

const OTHER_COMPANY = "cmp_other";
const ROWS: Membership[] = [
  rowOf("u_owner", "ADMIN", "Olivia Owner"),
  rowOf("u_owner", "OWNER", "Olivia Owner", OTHER_COMPANY),
  rowOf("u_blank", "MEMBER", ""),
  rowOf("u_elsewhere", "MEMBER", "Else Where", OTHER_COMPANY),
];

const ownerAt = (createdAt: Date, lastUsedCompanyId: string | null = COMPANY): UserRow => ({
  ...userRowOf("u_owner", { lastUsedCompanyId }),
  name: "Olivia Owner",
  createdAt,
});

const longAgo = new Date("2020-01-01T00:00:00Z");
const user = { id: "u_owner", name: "Olivia Owner" };

describe("consumer の API の session", () => {
  test("cookie を送った利用者には、user・現在の事業所の role・その事業所のメンバーだけを、契約の field だけで、Cache-Control を付けて返す", async () => {
    const res = await getSession(appWith(cookieSignedIn(ownerAt(longAgo), ROWS)));

    expect([res.status, res.headers.get("cache-control")]).toEqual([200, NO_STORE]);
    expect(await res.json<unknown>()).toStrictEqual({
      user,
      currentCompany: { companyId: COMPANY, role: "ADMIN" },
      members: [
        { userId: "u_owner", name: "Olivia Owner", email: "u_owner@example.com", role: "ADMIN" },
        { userId: "u_blank", name: "", email: "u_blank@example.com", role: "MEMBER" },
      ],
      justSignedUp: false,
    });
  });

  test.each([
    ["現在の事業所が無い", null, ROWS],
    ["覚えている事業所から外れた", COMPANY, ROWS.filter((row) => row.userId !== "u_owner")],
  ])("%s利用者は、currentCompany が null で members が空", async (_, current, rows) => {
    const app = appWith(cookieSignedIn(ownerAt(longAgo, current), rows));

    expect(await answered(getSession(app))).toStrictEqual([
      200,
      { user, currentCompany: null, members: [], justSignedUp: false },
    ]);
  });

  test.each([
    ["作った直後", 0, true],
    ["作ってから期限の 1 ミリ秒前", SIGN_UP_WINDOW_MS - 1, true],
    ["作ってから期限ちょうど", SIGN_UP_WINDOW_MS, false],
  ])("justSignedUp: %s", async (_, elapsedMs, justSignedUp) => {
    const now = Date.parse("2026-06-01T00:00:00Z");
    using _now = spyOn(Date, "now").mockReturnValue(now);
    const app = appWith(cookieSignedIn(ownerAt(new Date(now - elapsedMs)), ROWS));

    expect((await answered(getSession(app)))[1]).toMatchObject({ justSignedUp });
  });

  test("session が無い・user が削除済み・メールアドレスが変わった、のどれも一覧を読まずに、Cache-Control 付きの 401 NotSignedIn", async () => {
    const owner = ownerAt(longAgo);
    const unreadable = membershipRepoFailing(new Error("must not be read"));
    const layers = [
      Layer.mergeAll(signedOut(), unreadable),
      Layer.mergeAll(
        authLayer(() => sessionOfUser(owner)),
        userRepoLayer([]),
        unreadable,
      ),
      Layer.mergeAll(
        authLayer(() => sessionOf(owner.id, { email: "previous@example.com" })),
        userRepoLayer([owner]),
        unreadable,
      ),
    ];

    for (const layer of layers) {
      const res = await getSession(appWith(layer));
      expect([res.status, res.headers.get("cache-control")]).toEqual([401, NO_STORE]);
      expect(await res.json<unknown>()).toStrictEqual({ _tag: "NotSignedIn" });
    }
  });
});

describe("consumer の API の境界の失敗", () => {
  const authCause = new Error("auth down");
  const dbCause = new Error("db timeout");
  const owner = ownerAt(longAgo);

  test.each([
    [
      "session の better-auth の失敗",
      Layer.mergeAll(authFailing(authCause), userRepoLayer([]), membershipRepoLayer([])),
      getSession,
      authCause,
    ],
    [
      "session の DB の失敗",
      Layer.mergeAll(
        authLayer(() => sessionOfUser(owner)),
        userRepoLayer([owner]),
        membershipRepoFailing(dbCause),
      ),
      getSession,
      dbCause,
    ],
    [
      "checkMemberships の DB の失敗",
      Layer.succeed(
        MembershipRepo,
        partial<MembershipRepo["Service"]>({
          findMembershipsSeenWithCompany: () => Effect.fail(new DbError({ cause: dbCause })),
        }),
      ),
      (app: Hono) => postCheck(app, { companyId: COMPANY, userIds: [] }),
      dbCause,
    ],
  ])(
    "%sは Cache-Control 付きの 500 で、cause が consumerApi の名前で Sentry に届く",
    async (_, layer, send, cause) => {
      using _consoleError = spyOn(console, "error").mockImplementation(() => {});
      const res = await send(appWith(layer));

      expect([res.status, res.headers.get("cache-control")]).toEqual([500, NO_STORE]);
      expect(captured.map(([error, ctx]) => [error, ctx?.level, ctx?.tags?.handler])).toEqual([
        [cause, "warning", "consumerApi"],
      ]);
    },
  );
});

describe("consumer の API (実 DB)", () => {
  const prefix = "consumer-api-";
  const { it } = dbSuite(prefix);

  it("実際の better-auth の session cookie で、DB の join で引いた名前・メールアドレス・role を、画面のメンバーの一覧と同じ並びで返す", function* () {
    const db = yield* TestDb;
    const co = yield* db.seedCompany("same-order");
    const late = yield* db.seedUser("late", { lastUsedCompanyId: co });
    const early = yield* db.seedUser("early");
    yield* db.seedMembership(late.id, co, "MEMBER", new Date("2026-02-01T00:00:00Z"));
    yield* db.seedMembership(early.id, co, "OWNER", new Date("2026-01-01T00:00:00Z"));
    const { headers } = yield* createSessionFor(late.id);
    const cookie = headers.get("cookie") ?? "";

    const answer = yield* Effect.promise(() => answered(getSession(liveApp(), { cookie })));
    const onScreen = yield* listMembers(memberForTest(late.id, co, "MEMBER"));

    expect(answer).toMatchObject([
      200,
      {
        user: { id: late.id },
        currentCompany: { companyId: co, role: "MEMBER" },
        members: [
          { userId: early.id, name: "User early", email: early.email, role: "OWNER" },
          { userId: late.id, name: "User late", email: late.email, role: "MEMBER" },
        ],
      },
    ]);
    expect(onScreen.map((m) => m.userId)).toEqual([early.id, late.id]);
  });

  it("checkMemberships は、使える事業所では渡した人のうちその事業所に所属する人だけを Active で返す", function* () {
    const db = yield* TestDb;
    const own = CompanyId.make(yield* db.seedCompany("own"));
    const other = yield* db.seedCompany("other");
    const member = yield* db.seedUser("own-member");
    const elsewhere = yield* db.seedUser("elsewhere");
    const outsider = yield* db.seedUser("outsider");
    yield* db.seedMembership(member.id, own, "MEMBER");
    yield* db.seedMembership(elsewhere.id, other, "OWNER");
    const userIds = [member.id, elsewhere.id, outsider.id];

    const answers = yield* Effect.promise(async () => [
      await answered(postCheck(liveApp(), { companyId: own, userIds })),
      await answered(postCheck(liveApp(), { companyId: own, userIds: [] })),
    ]);

    expect(answers).toEqual([
      [200, { _tag: "Active", memberUserIds: [member.id] }],
      [200, { _tag: "Active", memberUserIds: [] }],
    ]);
  });

  it("checkMemberships は、削除済みの事業所を Deleted、記録の無い事業所を NotFound で返す", function* () {
    const db = yield* TestDb;
    const deleted = CompanyId.make(yield* db.seedCompany("deleted"));
    const member = yield* db.seedUser("deleted-member");
    yield* db.seedMembership(member.id, deleted, "OWNER");
    yield* db.markCompanyDeleted(deleted);
    const app = liveApp();

    const answers = yield* Effect.promise(async () => [
      await answered(postCheck(app, { companyId: deleted, userIds: [member.id] })),
      await answered(postCheck(app, { companyId: UNKNOWN_COMPANY, userIds: [member.id] })),
    ]);

    expect(answers).toEqual([
      [200, { _tag: "Deleted" }],
      [200, { _tag: "NotFound" }],
    ]);
  });
});

describe("契約の入力の範囲と、契約に無い path と method", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `consumer-api-u${i}`);

  test.each([
    ["1000 件の userIds", { companyId: UNKNOWN_COMPANY, userIds: ids(1000) }, 200],
    ["64 文字の user id", { companyId: UNKNOWN_COMPANY, userIds: ["u".repeat(64)] }, 200],
    ["65 文字の user id", { companyId: UNKNOWN_COMPANY, userIds: ["u".repeat(65)] }, 400],
    ["1001 件の userIds", { companyId: COMPANY, userIds: ids(1001) }, 400],
    ["空の user id", { companyId: COMPANY, userIds: [""] }, 400],
    ["形に合わない companyId", { companyId: "not-a-company-id", userIds: [] }, 400],
  ])("checkMemberships に %s を送ると、Cache-Control 付きの %i", async (_, body, status) => {
    const res = await postCheck(liveApp(), body);

    expect([res.status, res.headers.get("cache-control")]).toEqual([status, NO_STORE]);
  });

  test("契約の method 以外の request は handler に届かない", async () => {
    const app = liveApp();
    const statuses = [
      await app.request(CHECK_URL),
      await app.request(SESSION_URL, { method: "POST" }),
      await app.request("/consumer-api/other"),
    ].map((res) => res.status);

    expect(statuses).toEqual([404, 404, 404]);
  });
});
