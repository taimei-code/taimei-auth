import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { isJustSignedUp, type SessionData } from "@taimei-code/auth-client";
import {
  createTestingClient,
  type SignedInUserRequest,
  TESTING_PATH,
} from "@taimei-code/auth-client-non-production";
import { Effect, Schema } from "effect";
import { buildApp } from "../../src/app";
import { companySeenByConsumer } from "../../src/__tests__/consumer-company-view";
import { Role as ProtoRole } from "../../src/gen/auth/v1/auth_pb";
import { getTrustedOrigins } from "../../src/env";
import { dbTest } from "../../src/__tests__/live-runner";
import { TestDb } from "../../src/__tests__/test-db";
import { testingApiRoutes } from "../routes";

const decodeCompanyPayload = Schema.decodeUnknownSync(Schema.Struct({ company_id: Schema.String }));

const P = "signed-in-user-test-";
const { run, cleanup } = dbTest(P);
const [trustedOrigin] = getTrustedOrigins();
if (trustedOrigin === undefined) {
  throw new Error("AUTH_TRUSTED_ORIGINS is empty; the testing API refuses every returnTo");
}
const RETURN_TO = `${trustedOrigin}/after-sign-in`;
const UNTRUSTED_RETURN_TO = "https://attacker.example/";

const app = buildApp({ mountStatic: () => {} });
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

const createSignedInUser = (request: SignedInUserRequest) =>
  Effect.promise(() => testing.createSignedInUser(request));

const openLoginUrl = (loginUrl: string) => {
  const url = new URL(loginUrl);
  return Effect.promise(() => Promise.resolve(app.request(`${url.pathname}${url.search}`)));
};

const postToTestingApi = (
  path: "/signed-in-users" | "/current-company",
  body: string,
  contentType = "application/json",
) =>
  Promise.resolve(
    app.request(`${TESTING_PATH}${path}`, {
      method: "POST",
      headers: { "Content-Type": contentType },
      body,
    }),
  );

const switchAuditCount = (userId: string) =>
  TestDb.use((db) => db.readAuditRows(userId, "company_switched")).pipe(
    Effect.map((rows) => rows.length),
  );

const sessionDataOf = (createdAt: Date): SessionData => ({
  user: {
    id: "u",
    name: "n",
    email: "e",
    emailVerified: false,
    createdAt: createdAt.toISOString(),
    updatedAt: createdAt.toISOString(),
  },
  session: { id: "s", expiresAt: "", kind: "user" },
});

describe("試験 API で作る利用者と事業所", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("本番以外の package は試験 API の path の接頭辞を出す", () => {
    expect(TESTING_PATH).toBe("/testing/v1");
  });

  test("指定した role の順に事業所に所属し、最初の事業所が現在の事業所になる", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        const db = yield* TestDb;
        const roleOf = new Map(
          (yield* db.readMemberships(signedIn.userId)).map((m) => [m.companyId, m.role]),
        );
        expect(signedIn.companyIds.map((id) => roleOf.get(id))).toEqual(["OWNER", "ADMIN"]);
        expect((yield* db.readUser(signedIn.userId))?.lastUsedCompanyId).toBe(
          signedIn.companyIds[0],
        );
      }),
    ));

  test("ADMIN と MEMBER の所属は招待と受諾で作り、事業所ごとに招待の送信と受諾の audit を 1 件ずつ残す", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { role: "ADMIN" }, { role: "MEMBER" }],
          returnTo: RETURN_TO,
        });
        const db = yield* TestDb;
        const [, adminCompany, memberCompany] = signedIn.companyIds;
        const invitedCompanies = [adminCompany, memberCompany];
        const companyIdsOf = (rows: readonly { payload: unknown }[]) =>
          rows.map((row) => decodeCompanyPayload(row.payload).company_id).sort();

        const accepted = yield* db.readAuditRows(signedIn.userId, "invitation_accepted");
        expect(companyIdsOf(accepted)).toEqual([...invitedCompanies].sort());
        for (const companyId of invitedCompanies) {
          if (companyId === undefined) throw new Error("no company was created");
          const [owner] = (yield* db.readMembershipsOfCompany(companyId)).filter(
            (m) => m.role === "OWNER",
          );
          if (owner === undefined) throw new Error("the company has no owner");
          expect(companyIdsOf(yield* db.readAuditRows(owner.userId, "invitation_sent"))).toEqual([
            companyId,
          ]);
        }
      }),
    ));

  test("最初の事業所へ戻す切り替えの audit は、直前の事業所を最後に所属した事業所とする", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        const [first, second] = signedIn.companyIds;
        const switched = yield* TestDb.use((db) =>
          db.readAuditRows(signedIn.userId, "company_switched"),
        );
        expect(switched.at(-1)?.payload).toEqual({
          from_company_id: second,
          to_company_id: first,
        });
      }),
    ));

  test("OWNER 以外の role の事業所の OWNER は、作った利用者とは別の user である", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        const [adminCompany] = signedIn.companyIds;
        if (adminCompany === undefined) throw new Error("no company was created");
        const owners = (yield* TestDb.use((db) => db.readMembershipsOfCompany(adminCompany)))
          .filter((m) => m.role === "OWNER")
          .map((m) => m.userId);
        expect(owners).toHaveLength(1);
        expect(owners).not.toContain(signedIn.userId);
      }),
    ));

  test("companies が空なら、所属も現在の事業所も無い", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({ companies: [], returnTo: RETURN_TO });
        const db = yield* TestDb;
        expect(signedIn.companyIds).toEqual([]);
        expect(yield* db.readMemberships(signedIn.userId)).toEqual([]);
        expect((yield* db.readUser(signedIn.userId))?.lastUsedCompanyId).toBeNull();
      }),
    ));

  test("返す email は試験の利用者の形で、作った user の email と同じ", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({ companies: [], returnTo: RETURN_TO });
        expect(signedIn.email).toMatch(/^test-user-[0-9a-f-]{36}@example\.com$/);
        expect((yield* TestDb.use((db) => db.readUser(signedIn.userId)))?.email).toBe(
          signedIn.email,
        );
      }),
    ));

  test("指定した名前で利用者と事業所を作り、省くと既定の名前になる", () =>
    run(
      Effect.gen(function* () {
        const named = yield* createSignedInUser({
          name: "山田 試験",
          companies: [{ name: "Acme 試験", role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const unnamed = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const [namedCompany] = named.companyIds;
        const [unnamedCompany] = unnamed.companyIds;
        if (namedCompany === undefined || unnamedCompany === undefined) {
          throw new Error("no company was created");
        }
        const db = yield* TestDb;
        expect((yield* db.readUser(named.userId))?.name).toBe("山田 試験");
        expect((yield* db.readCompany(namedCompany))?.name).toBe("Acme 試験");
        expect((yield* db.readUser(unnamed.userId))?.name).toBe("Test User");
        expect((yield* db.readCompany(unnamedCompany))?.name).toBe("Test Company");
      }),
    ));

  test("ログイン URL を開くと session の cookie が付いて returnTo へ移り、同じ URL は二度は使えない", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({ companies: [], returnTo: RETURN_TO });

        const opened = yield* openLoginUrl(signedIn.loginUrl);
        expect(opened.status).toBe(302);
        expect(opened.headers.get("location")).toBe(RETURN_TO);
        expect(opened.headers.get("set-cookie")).toContain("session_token=");

        const reopened = yield* openLoginUrl(signedIn.loginUrl);
        expect(reopened.headers.get("location")).not.toBe(RETURN_TO);
      }),
    ));

  test("returnTo の query の値が %26 を含んでも、ログイン URL を開くと同じ文字列の returnTo へ移る", () =>
    run(
      Effect.gen(function* () {
        const returnTo = `${trustedOrigin}/after-sign-in?next=%2Fx%3Fa%3D1%26b%3D2`;
        const signedIn = yield* createSignedInUser({ companies: [], returnTo });

        const opened = yield* openLoginUrl(signedIn.loginUrl);

        expect(opened.headers.get("location")).toBe(returnTo);
      }),
    ));

  test("returnTo に実在する招待の token があり招待のメールが送られても、利用者を作り、loginUrl の callbackURL は returnTo になる", () =>
    run(
      Effect.gen(function* () {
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
        const signedIn = yield* createSignedInUser({ companies: [], returnTo });
        expect(new URL(signedIn.loginUrl).searchParams.get("callbackURL")).toBe(returnTo);
      }),
    ));

  test("作った直後の利用者は、SDK の isJustSignedUp で登録の直後と判定される", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({ companies: [], returnTo: RETURN_TO });
        const row = yield* TestDb.use((db) => db.readUser(signedIn.userId));
        if (!row) throw new Error("user not created");
        expect(isJustSignedUp(sessionDataOf(row.createdAt))).toBe(true);
      }),
    ));
});

describe("試験 API で既存の事業所に利用者を入れる", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  const ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;
  const MISSING_COMPANY_ID = `${P}missing-company`;

  const existingCompany = Effect.gen(function* () {
    const owner = yield* createSignedInUser({
      companies: [{ role: "OWNER" }],
      returnTo: RETURN_TO,
    });
    const [companyId] = owner.companyIds;
    if (companyId === undefined) throw new Error("no company was created");
    return companyId;
  });

  const membershipsOf = (companyId: string) =>
    TestDb.use((db) => db.readMembershipsOfCompany(companyId)).pipe(
      Effect.map((rows) => rows.map((m) => `${m.userId}:${m.role}`).sort()),
    );

  test("既存の事業所の識別子と role を指定すると、作った利用者はその事業所にその role で所属する", () =>
    run(
      Effect.gen(function* () {
        for (const role of ROLES) {
          const companyId = yield* existingCompany;
          const colleague = yield* createSignedInUser({
            companies: [{ companyId, role }],
            returnTo: RETURN_TO,
          });
          expect(colleague.companyIds).toEqual([companyId]);
          const memberships = yield* TestDb.use((db) => db.readMemberships(colleague.userId));
          expect(memberships.map((m) => [m.companyId, m.role])).toEqual([[companyId, role]]);
        }
      }),
    ));

  test("既存の事業所に入れた後、その事業所の所属は元の所属に作った利用者 1 人を足したもので、OWNER は 1 人以上いる", () =>
    run(
      Effect.gen(function* () {
        for (const role of ROLES) {
          const companyId = yield* existingCompany;
          const before = yield* membershipsOf(companyId);
          const colleague = yield* createSignedInUser({
            companies: [{ companyId, role }],
            returnTo: RETURN_TO,
          });
          const after = yield* membershipsOf(companyId);
          expect(after).toEqual([...before, `${colleague.userId}:${role}`].sort());
          expect(after.filter((m) => m.endsWith(":OWNER")).length).toBeGreaterThanOrEqual(1);
        }
      }),
    ));

  test("新しい事業所と既存の事業所を 1 回の呼び出しで混ぜると、指定の順に所属し、応答の key は今と同じ", () =>
    run(
      Effect.gen(function* () {
        const companyId = yield* existingCompany;
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { companyId, role: "MEMBER" }, { role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        expect(Object.keys(signedIn).sort()).toEqual(["companyIds", "email", "loginUrl", "userId"]);
        const [created, joined, invited] = signedIn.companyIds;
        expect(joined).toBe(companyId);
        expect(new Set([created, joined, invited]).size).toBe(3);
        const roleOf = new Map(
          (yield* TestDb.use((db) => db.readMemberships(signedIn.userId))).map((m) => [
            m.companyId,
            m.role,
          ]),
        );
        expect(signedIn.companyIds.map((id) => roleOf.get(id))).toEqual([
          "OWNER",
          "MEMBER",
          "ADMIN",
        ]);
      }),
    ));

  test("最初の要素が既存の事業所なら、その事業所が現在の事業所になる", () =>
    run(
      Effect.gen(function* () {
        const companyId = yield* existingCompany;
        const signedIn = yield* createSignedInUser({
          companies: [{ companyId, role: "MEMBER" }, { role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        expect((yield* TestDb.use((db) => db.readUser(signedIn.userId)))?.lastUsedCompanyId).toBe(
          companyId,
        );
      }),
    ));

  test("OWNER が複数いる既存の事業所では、最も早く所属した OWNER が招待した記録を残す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const first = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const [companyId] = first.companyIds;
        if (companyId === undefined) throw new Error("no company was created");
        const second = yield* createSignedInUser({
          companies: [{ companyId, role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        yield* createSignedInUser({
          companies: [{ companyId, role: "MEMBER" }],
          returnTo: RETURN_TO,
        });

        expect((yield* db.readAuditRows(first.userId, "invitation_sent")).length).toBe(2);
        expect(yield* db.readAuditRows(second.userId, "invitation_sent")).toEqual([]);
      }),
    ));

  test("存在しない事業所の識別子を指定すると、試験 API は失敗を返し、SDK の client は例外を投げる", async () => {
    const request = {
      companies: [{ companyId: MISSING_COMPANY_ID, role: "ADMIN" as const }],
      returnTo: RETURN_TO,
    };
    expect((await postToTestingApi("/signed-in-users", JSON.stringify(request))).ok).toBe(false);
    await expect(testing.createSignedInUser(request)).rejects.toThrow(
      "taimei-auth testing /signed-in-users failed with",
    );
  });

  test("削除済みの事業所の識別子を指定すると、試験 API は失敗を返す", () =>
    run(
      Effect.gen(function* () {
        const companyId = yield* existingCompany;
        yield* TestDb.use((db) => db.markCompanyDeleted(companyId));
        const response = yield* Effect.promise(() =>
          postToTestingApi(
            "/signed-in-users",
            JSON.stringify({ companies: [{ companyId, role: "ADMIN" }], returnTo: RETURN_TO }),
          ),
        );
        expect(response.ok).toBe(false);
      }),
    ));
});

describe("試験 API で試験の利用者の現在の事業所を切り替える", () => {
  test("SDK の setCurrentCompany で切り替えると、VerifySession と GetSession がその事業所と role を現在の事業所として見せ、切り替えを audit に残す", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        const [first, second] = signedIn.companyIds;
        if (first === undefined || second === undefined) throw new Error("no company was created");
        const switchAuditCountBefore = yield* switchAuditCount(signedIn.userId);

        const result = yield* Effect.promise(() =>
          testing.setCurrentCompany({ userId: signedIn.userId, companyId: second }),
        );

        expect(result).toEqual({ ok: true });
        const seen = yield* companySeenByConsumer(P, signedIn.userId);
        expect(seen.verifySession).toEqual({ companyId: second, role: ProtoRole.ADMIN });
        expect(seen.getSession).toEqual(seen.verifySession);
        const switched = yield* TestDb.use((db) =>
          db.readAuditRows(signedIn.userId, "company_switched"),
        );
        expect(switched).toHaveLength(switchAuditCountBefore + 1);
        expect(switched.at(-1)?.payload).toEqual({
          from_company_id: first,
          to_company_id: second,
        });
      }),
    ));

  test("既に現在の事業所である事業所へ切り替えると ok を返し、現在の事業所も audit も変えない", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }, { role: "ADMIN" }],
          returnTo: RETURN_TO,
        });
        const [first] = signedIn.companyIds;
        if (first === undefined) throw new Error("no company was created");
        const switchAuditCountBefore = yield* switchAuditCount(signedIn.userId);

        const result = yield* Effect.promise(() =>
          testing.setCurrentCompany({ userId: signedIn.userId, companyId: first }),
        );

        expect(result).toEqual({ ok: true });
        expect(yield* switchAuditCount(signedIn.userId)).toBe(switchAuditCountBefore);
        expect((yield* TestDb.use((db) => db.readUser(signedIn.userId)))?.lastUsedCompanyId).toBe(
          first,
        );
      }),
    ));

  test("所属しない事業所への SDK の setCurrentCompany は 400 の例外になり、現在の事業所を変えない", () =>
    run(
      Effect.gen(function* () {
        const signedIn = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const other = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });

        const [otherCompany] = other.companyIds;
        if (otherCompany === undefined) throw new Error("no company was created");
        const rejected = yield* Effect.tryPromise(() =>
          testing.setCurrentCompany({
            userId: signedIn.userId,
            companyId: otherCompany,
          }),
        ).pipe(Effect.flip);

        expect(rejected.cause).toEqual(
          new Error("taimei-auth testing /current-company failed with 400"),
        );
        expect((yield* TestDb.use((db) => db.readUser(signedIn.userId)))?.lastUsedCompanyId).toBe(
          signedIn.companyIds[0],
        );
      }),
    ));

  test.each([
    ["利用者がいなければ 404", JSON.stringify({ userId: `${P}missing-user`, companyId: "c" }), 404],
    ["body が JSON でなければ 400", "{", 400],
    ["companyId が無ければ 400", JSON.stringify({ userId: "u" }), 400],
    ["userId が文字列でなければ 400", JSON.stringify({ userId: 1, companyId: "c" }), 400],
  ])("%s を返す", async (_, body, status) => {
    expect((await postToTestingApi("/current-company", body)).status).toBe(status);
  });
});

describe("試験 API が受け付けない request", () => {
  test("returnTo の origin が信頼する origin でなければ 400 を返し、利用者を作らない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const before = (yield* db.readUserIdsByEmailPrefix("test-user-")).length;
        const response = yield* Effect.promise(() =>
          postToTestingApi(
            "/signed-in-users",
            JSON.stringify({ companies: [], returnTo: UNTRUSTED_RETURN_TO }),
          ),
        );
        expect(response.status).toBe(400);
        expect((yield* db.readUserIdsByEmailPrefix("test-user-")).length).toBe(before);
      }),
    ));

  test("1 つの所属の要素に新しい事業所の名前と既存の事業所の識別子の両方があれば 400 を返し、利用者を作らない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const before = (yield* db.readUserIdsByEmailPrefix("test-user-")).length;
        const response = yield* Effect.promise(() =>
          postToTestingApi(
            "/signed-in-users",
            JSON.stringify({
              companies: [{ name: "Acme", companyId: "cmp_any", role: "ADMIN" }],
              returnTo: RETURN_TO,
            }),
          ),
        );
        expect(response.status).toBe(400);
        expect((yield* db.readUserIdsByEmailPrefix("test-user-")).length).toBe(before);
      }),
    ));

  test("存在しない事業所か削除済みの事業所の識別子があれば、前の要素が新しい事業所でも 404 を返し、利用者も事業所も作らない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const [deletedCompanyId] = owner.companyIds;
        if (deletedCompanyId === undefined) throw new Error("no company was created");
        yield* db.markCompanyDeleted(deletedCompanyId);

        for (const companyId of [`${P}missing-company`, deletedCompanyId]) {
          const usersBefore = (yield* db.readUserIdsByEmailPrefix("test-user-")).length;
          const companiesBefore = (yield* db.readCompanyIdsByName("Test Company")).length;
          const response = yield* Effect.promise(() =>
            postToTestingApi(
              "/signed-in-users",
              JSON.stringify({
                companies: [{ role: "OWNER" }, { companyId, role: "ADMIN" }],
                returnTo: RETURN_TO,
              }),
            ),
          );
          expect(response.status).toBe(404);
          expect((yield* db.readUserIdsByEmailPrefix("test-user-")).length).toBe(usersBefore);
          expect((yield* db.readCompanyIdsByName("Test Company")).length).toBe(companiesBefore);
        }
      }),
    ));

  test("同じ既存の事業所を 1 回の呼び出しで 2 度指定すると 400 を返し、利用者を作らない", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* createSignedInUser({
          companies: [{ role: "OWNER" }],
          returnTo: RETURN_TO,
        });
        const [companyId] = owner.companyIds;
        if (companyId === undefined) throw new Error("no company was created");
        const before = (yield* db.readUserIdsByEmailPrefix("test-user-")).length;
        const response = yield* Effect.promise(() =>
          postToTestingApi(
            "/signed-in-users",
            JSON.stringify({
              companies: [
                { companyId, role: "ADMIN" },
                { companyId, role: "MEMBER" },
              ],
              returnTo: RETURN_TO,
            }),
          ),
        );
        expect(response.status).toBe(400);
        expect((yield* db.readUserIdsByEmailPrefix("test-user-")).length).toBe(before);
      }),
    ));

  test.each([
    ["returnTo が URL でない", JSON.stringify({ companies: [], returnTo: "not a url" })],
    [
      "role が決まった値でない",
      JSON.stringify({ companies: [{ role: "KING" }], returnTo: RETURN_TO }),
    ],
    ["body が JSON でない", "{"],
    [
      "事業所の名前が空白だけ",
      JSON.stringify({ companies: [{ name: "   ", role: "OWNER" }], returnTo: RETURN_TO }),
    ],
    ["利用者の名前が空白だけ", JSON.stringify({ name: "   ", companies: [], returnTo: RETURN_TO })],
  ])("%s なら 400 を返す", async (_, body) => {
    expect((await postToTestingApi("/signed-in-users", body)).status).toBe(400);
  });

  test.each([
    ["/signed-in-users", JSON.stringify({ companies: [], returnTo: RETURN_TO })],
    ["/current-company", JSON.stringify({ userId: `${P}missing-user`, companyId: "c" })],
  ] as const)("%s は、Content-Type が application/json でなければ body が JSON でも 400 を返す", async (path, body) => {
    expect((await postToTestingApi(path, body, "text/plain")).status).toBe(400);
  });

  test("SDK の client は 2xx でない応答を、path と status を含む例外にする", async () => {
    await expect(
      testing.createSignedInUser({ companies: [], returnTo: UNTRUSTED_RETURN_TO }),
    ).rejects.toThrow("taimei-auth testing /signed-in-users failed with 400");
  });
});
