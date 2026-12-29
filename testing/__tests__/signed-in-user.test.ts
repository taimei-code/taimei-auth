import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { buildTestApp } from "../../src/__tests__/test-app";
import {
  createTestingClient,
  type SignedInUserRequest,
  TESTING_PATH,
} from "@taimei-code/auth-client-non-production";
import { Effect, Schema } from "effect";
import {
  companySeenByConsumer,
  consumerSessionAs,
} from "../../src/__tests__/consumer-company-view";
import { getTrustedOrigins } from "../../src/env";
import { dbSuite } from "../../src/__tests__/scenario";
import {
  browserCookieHeaders,
  PAST_REAUTHENTICATION_WINDOW_MS,
  sessionUserIdOf,
} from "../../src/__tests__/session-helpers";
import { TestDb } from "../../src/__tests__/test-db";
import { testingApiRoutes } from "../routes";
import { backdateSignedInSession } from "../session-age";

const decodeCompanyPayload = Schema.decodeUnknownSync(Schema.Struct({ company_id: Schema.String }));

const P = "signed-in-user-test-";
const { it } = dbSuite(P);
const [trustedOrigin] = getTrustedOrigins();
if (trustedOrigin === undefined) {
  throw new Error("AUTH_TRUSTED_ORIGINS is empty; the testing API refuses every returnTo");
}
const RETURN_TO = `${trustedOrigin}/after-sign-in`;
const UNTRUSTED_RETURN_TO = "https://attacker.example/";

const app = buildTestApp();
app.route("/", testingApiRoutes());
let server: ReturnType<typeof Bun.serve>;
let testing: ReturnType<typeof createTestingClient>;

beforeAll(() => {
  server = Bun.serve({ port: 0, fetch: app.fetch });
  testing = createTestingClient(`http://localhost:${server.port}`);
});

afterAll(async () => {
  await server.stop(true);
});

const createSignedInUser = (
  companies: SignedInUserRequest["companies"],
  rest: { name?: string; returnTo?: string } = {},
) => Effect.promise(() => testing.createSignedInUser({ companies, returnTo: RETURN_TO, ...rest }));

const createCompany = Effect.gen(function* () {
  const owner = yield* createSignedInUser([{ role: "OWNER" }]);
  const [companyId] = owner.companyIds;
  if (companyId === undefined) throw new Error("no company was created");
  return { ownerId: owner.userId, companyId };
});

const openLoginUrl = (loginUrl: string) => {
  const url = new URL(loginUrl);
  return Effect.promise(async () => app.request(`${url.pathname}${url.search}`));
};

const userOf = (userId: string) => TestDb.use((db) => db.readUser(userId));

const membershipsOf = (userId: string) =>
  TestDb.use((db) => db.readMemberships(userId)).pipe(
    Effect.map((rows) => new Map(rows.map((m) => [m.companyId, m.role]))),
  );

const membersOf = (companyId: string) =>
  TestDb.use((db) => db.readMembershipsOfCompany(companyId)).pipe(
    Effect.map((rows) => rows.map((m) => `${m.userId}:${m.role}`).sort()),
  );

const auditRows = (userId: string, eventType: string) =>
  TestDb.use((db) => db.readAuditRows(userId, eventType));

describe("試験 API で作る利用者と事業所", () => {
  test("本番以外の package は試験 API の path の接頭辞を出す", () => {
    expect(TESTING_PATH).toBe("/testing/v1");
  });

  it("指定した role の順に事業所に所属し、consumer の session は最初の事業所を現在の事業所として見せる", function* () {
    const signedIn = yield* createSignedInUser([{ role: "OWNER" }, { role: "ADMIN" }]);
    const roleOf = yield* membershipsOf(signedIn.userId);
    expect(signedIn.companyIds.map((id) => roleOf.get(id))).toEqual(["OWNER", "ADMIN"]);
    expect(yield* companySeenByConsumer(P, signedIn.userId)).toEqual({
      companyId: signedIn.companyIds[0],
      role: "OWNER",
    });
  });

  it("ログインする前からメール確認済みなので、ログイン後に session を古くしても有効である (better-auth は、未確認の利用者が初めてログインすると、それより前の session を失効させる)", function* () {
    const signedIn = yield* createSignedInUser([]);
    expect((yield* userOf(signedIn.userId))?.emailVerified).toBe(true);

    const cookie = browserCookieHeaders(yield* openLoginUrl(signedIn.loginUrl));
    yield* backdateSignedInSession(cookie, PAST_REAUTHENTICATION_WINDOW_MS / 1000);

    expect(yield* sessionUserIdOf(cookie)).toBe(signedIn.userId);
  });

  it("ADMIN と MEMBER の所属は、別の利用者 1 人を OWNER にした事業所への招待と受諾で作り、事業所ごとに audit を 1 件ずつ残す", function* () {
    const signedIn = yield* createSignedInUser([
      { role: "OWNER" },
      { role: "ADMIN" },
      { role: "MEMBER" },
    ]);
    const invitedCompanies = signedIn.companyIds.slice(1);
    const companyIdsOf = (rows: readonly { payload: unknown }[]) =>
      rows.map((row) => decodeCompanyPayload(row.payload).company_id).sort();

    const accepted = yield* auditRows(signedIn.userId, "invitation_accepted");
    expect(companyIdsOf(accepted)).toEqual([...invitedCompanies].sort());
    for (const companyId of invitedCompanies) {
      const members = yield* TestDb.use((db) => db.readMembershipsOfCompany(companyId));
      const owners = members.filter((m) => m.role === "OWNER").map((m) => m.userId);
      expect(owners).toHaveLength(1);
      expect(owners).not.toContain(signedIn.userId);
      const sent = yield* auditRows(owners[0] ?? "", "invitation_sent");
      expect(companyIdsOf(sent)).toEqual([companyId]);
    }
  });

  it("最初の事業所へ戻す切り替えの audit は、直前の事業所を最後に所属した事業所とする", function* () {
    const signedIn = yield* createSignedInUser([{ role: "OWNER" }, { role: "ADMIN" }]);
    const [first, second] = signedIn.companyIds;
    const switched = yield* auditRows(signedIn.userId, "company_switched");
    expect(switched.at(-1)?.payload).toEqual({
      from_company_id: second,
      to_company_id: first,
    });
  });

  it("companies が空なら、所属も現在の事業所も無い", function* () {
    const signedIn = yield* createSignedInUser([]);
    expect(signedIn.companyIds).toEqual([]);
    expect(yield* membershipsOf(signedIn.userId)).toEqual(new Map());
    expect((yield* userOf(signedIn.userId))?.lastUsedCompanyId).toBeNull();
  });

  it("返す email は試験の利用者の形で、作った user の email と同じ", function* () {
    const signedIn = yield* createSignedInUser([]);
    expect(signedIn.email).toMatch(/^test-user-[0-9a-f-]{36}@example\.com$/);
    expect((yield* userOf(signedIn.userId))?.email).toBe(signedIn.email);
  });

  it("指定した名前で利用者と事業所を作り、省くと既定の名前になる", function* () {
    const named = yield* createSignedInUser([{ name: "Acme 試験", role: "OWNER" }], {
      name: "山田 試験",
    });
    const unnamed = yield* createSignedInUser([{ role: "OWNER" }]);
    const db = yield* TestDb;
    const namesOf = (signedIn: typeof named) =>
      Effect.all([userOf(signedIn.userId), db.readCompany(signedIn.companyIds[0] ?? "")]).pipe(
        Effect.map((rows) => rows.map((row) => row?.name)),
      );
    expect(yield* namesOf(named)).toEqual(["山田 試験", "Acme 試験"]);
    expect(yield* namesOf(unnamed)).toEqual(["Test User", "Test Company"]);
  });

  it.each([
    ["path だけ", "/after-sign-in"],
    ["query の値に %26 を含む", "/after-sign-in?next=%2Fx%3Fa%3D1%26b%3D2"],
  ])(
    "returnTo が %s 時も、ログイン URL を開くと session の cookie が付いて同じ returnTo へ移り、二度は使えない",
    function* ([, path]) {
      const returnTo = `${trustedOrigin}${path}`;
      const signedIn = yield* createSignedInUser([], { returnTo });

      const opened = yield* openLoginUrl(signedIn.loginUrl);
      expect(opened.status).toBe(302);
      expect(opened.headers.get("location")).toBe(returnTo);
      expect(opened.headers.get("set-cookie")).toContain("session_token=");

      const reopened = yield* openLoginUrl(signedIn.loginUrl);
      expect(reopened.headers.get("location")).not.toBe(returnTo);
    },
  );

  it("returnTo に実在する招待の token があり招待のメールが送られても、利用者を作り、loginUrl の callbackURL は returnTo になる", function* () {
    const db = yield* TestDb;
    const owner = yield* db.seedUser("invitation-return-owner");
    const co = yield* db.seedCompany("invitation-return");
    yield* db.seedMembership(owner.id, co, "OWNER");
    const invitation = yield* db.seedInvitation({
      companyId: co,
      email: `${P}invitee@example.com`,
      role: "MEMBER",
      invitedByUserId: owner.id,
    });
    const returnTo = `${trustedOrigin}/auth/signup/accept-invitation?invitation_token=${invitation.token}`;
    const signedIn = yield* createSignedInUser([], { returnTo });
    expect(new URL(signedIn.loginUrl).searchParams.get("callbackURL")).toBe(returnTo);
  });

  it("作った直後の利用者は、consumer の API の session で justSignedUp が true になる", function* () {
    const signedIn = yield* createSignedInUser([]);
    const session = yield* consumerSessionAs("signed-in-", signedIn.userId);
    expect(session.justSignedUp).toBe(true);
  });
});

describe("試験 API で既存の事業所に利用者を入れる", () => {
  it("既存の事業所の識別子と role を指定すると、その事業所の元の所属に、作った利用者 1 人をその role で足す", function* () {
    for (const role of ["OWNER", "ADMIN", "MEMBER"] as const) {
      const { companyId } = yield* createCompany;
      const before = yield* membersOf(companyId);
      const colleague = yield* createSignedInUser([{ companyId, role }]);
      expect(colleague.companyIds).toEqual([companyId]);
      expect(yield* membershipsOf(colleague.userId)).toEqual(new Map([[companyId, role]]));
      expect(yield* membersOf(companyId)).toEqual(
        [...before, `${colleague.userId}:${role}`].sort(),
      );
    }
  });

  it("新しい事業所と既存の事業所を混ぜると指定の順に所属し、最初の要素の事業所が現在の事業所になる", function* () {
    const { companyId } = yield* createCompany;
    const signedIn = yield* createSignedInUser([
      { companyId, role: "MEMBER" },
      { role: "OWNER" },
      { role: "ADMIN" },
    ]);
    expect(Object.keys(signedIn).sort()).toEqual(["companyIds", "email", "loginUrl", "userId"]);
    expect(signedIn.companyIds[0]).toBe(companyId);
    expect(new Set(signedIn.companyIds).size).toBe(3);
    const roleOf = yield* membershipsOf(signedIn.userId);
    expect(signedIn.companyIds.map((id) => roleOf.get(id))).toEqual(["MEMBER", "OWNER", "ADMIN"]);
    expect((yield* userOf(signedIn.userId))?.lastUsedCompanyId).toBe(companyId);
  });

  it("OWNER が複数いる既存の事業所では、最も早く所属した OWNER が招待した記録を残す", function* () {
    const { ownerId, companyId } = yield* createCompany;
    const second = yield* createSignedInUser([{ companyId, role: "OWNER" }]);
    yield* createSignedInUser([{ companyId, role: "MEMBER" }]);

    expect(yield* auditRows(ownerId, "invitation_sent")).toHaveLength(2);
    expect(yield* auditRows(second.userId, "invitation_sent")).toEqual([]);
  });
});

describe("試験 API で試験の利用者の現在の事業所を切り替える", () => {
  const createOwnerAdmin = Effect.gen(function* () {
    const signedIn = yield* createSignedInUser([{ role: "OWNER" }, { role: "ADMIN" }]);
    const [first, second] = signedIn.companyIds;
    if (first === undefined || second === undefined) throw new Error("no company was created");
    const switches = (yield* auditRows(signedIn.userId, "company_switched")).length;
    return { userId: signedIn.userId, first, second, switches };
  });

  const setCurrentCompany = (userId: string, companyId: string) =>
    Effect.tryPromise(() => testing.setCurrentCompany({ userId, companyId }));

  it("SDK の setCurrentCompany で切り替えると、consumer の session がその事業所と role を現在の事業所として見せ、切り替えを audit に残す", function* () {
    const { userId, first, second, switches } = yield* createOwnerAdmin;

    expect(yield* setCurrentCompany(userId, second)).toEqual({ ok: true });
    expect(yield* companySeenByConsumer(P, userId)).toEqual({
      companyId: second,
      role: "ADMIN",
    });
    const switched = yield* auditRows(userId, "company_switched");
    expect(switched).toHaveLength(switches + 1);
    expect(switched.at(-1)?.payload).toEqual({
      from_company_id: first,
      to_company_id: second,
    });
  });

  it("既に現在の事業所である事業所へ切り替えると ok を返し、現在の事業所も audit も変えない", function* () {
    const { userId, first, switches } = yield* createOwnerAdmin;

    expect(yield* setCurrentCompany(userId, first)).toEqual({ ok: true });
    expect(yield* auditRows(userId, "company_switched")).toHaveLength(switches);
    expect((yield* userOf(userId))?.lastUsedCompanyId).toBe(first);
  });

  it("所属しない事業所への SDK の setCurrentCompany は 400 の例外になり、現在の事業所を変えない", function* () {
    const { userId, first } = yield* createOwnerAdmin;
    const { companyId } = yield* createCompany;

    const rejected = yield* setCurrentCompany(userId, companyId).pipe(Effect.flip);

    expect(rejected.cause).toEqual(
      new Error("taimei-auth testing /current-company failed with 400"),
    );
    expect((yield* userOf(userId))?.lastUsedCompanyId).toBe(first);
  });
});

const signedInUsers = (companies: unknown[], rest: object = {}) =>
  JSON.stringify({ companies, returnTo: RETURN_TO, ...rest });

const rejectedRequests = (companyId: string, deletedCompanyId: string) => {
  const users = "/signed-in-users";
  const current = "/current-company";
  const newThen = (id: string) =>
    signedInUsers([{ role: "OWNER" }, { companyId: id, role: "ADMIN" }]);
  return [
    [
      "returnTo が信頼しない origin",
      users,
      signedInUsers([], { returnTo: UNTRUSTED_RETURN_TO }),
      400,
    ],
    ["returnTo が URL でない", users, signedInUsers([], { returnTo: "not a url" }), 400],
    ["role が決まった値でない", users, signedInUsers([{ role: "KING" }]), 400],
    ["body が JSON でない", users, "{", 400],
    ["事業所の名前が空白だけ", users, signedInUsers([{ name: "   ", role: "OWNER" }]), 400],
    ["利用者の名前が空白だけ", users, signedInUsers([], { name: "   " }), 400],
    [
      "1 要素に事業所の名前と識別子の両方",
      users,
      signedInUsers([{ name: "Acme", companyId, role: "ADMIN" }]),
      400,
    ],
    [
      "同じ既存の事業所が 2 度",
      users,
      signedInUsers([
        { companyId, role: "ADMIN" },
        { companyId, role: "MEMBER" },
      ]),
      400,
    ],
    ["存在しない事業所", users, newThen(`${P}missing-company`), 404],
    ["削除済みの事業所", users, newThen(deletedCompanyId), 404],
    ["切り替えの利用者がいない", current, `{"userId":"${P}missing","companyId":"c"}`, 404],
    ["切り替えの body が JSON でない", current, "{", 400],
    ["切り替えに companyId が無い", current, `{"userId":"u"}`, 400],
    ["切り替えの userId が文字列でない", current, `{"userId":1,"companyId":"c"}`, 400],
    ["Content-Type が JSON でない", users, signedInUsers([]), 400, "text/plain"],
    [
      "切り替えの Content-Type が JSON でない",
      current,
      `{"userId":"${P}missing","companyId":"c"}`,
      400,
      "text/plain",
    ],
  ] as const;
};

describe("試験 API が受け付けない request", () => {
  it("表の status を返し、前の要素が新しい事業所でも、利用者も事業所も作らない", function* () {
    const db = yield* TestDb;
    const { companyId } = yield* createCompany;
    const deleted = (yield* createCompany).companyId;
    yield* db.markCompanyDeleted(deleted);
    const count = Effect.all([
      db.readUserIdsByEmailPrefix("test-user-"),
      db.readCompanyIdsByName("Test Company"),
    ]).pipe(Effect.map((rows) => rows.map((ids) => ids.length)));
    const before = yield* count;
    const rows = rejectedRequests(companyId, deleted);

    const seen = yield* Effect.forEach(
      rows,
      ([title, path, body, , contentType = "application/json"]) =>
        Effect.promise(async (): Promise<string> => {
          const response = await app.request(`${TESTING_PATH}${path}`, {
            method: "POST",
            headers: { "Content-Type": contentType },
            body,
          });
          return `${title}: ${response.status}`;
        }),
    );

    expect([...seen]).toEqual(rows.map(([title, , , status]) => `${title}: ${status}`));
    expect(yield* count).toEqual(before);
  });

  test("SDK の client は 2xx でない応答を、path と status を含む例外にする", async () => {
    await expect(
      testing.createSignedInUser({ companies: [], returnTo: UNTRUSTED_RETURN_TO }),
    ).rejects.toThrow("taimei-auth testing /signed-in-users failed with 400");
  });
});
