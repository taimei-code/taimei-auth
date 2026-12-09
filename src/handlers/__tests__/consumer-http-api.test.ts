import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import {
  CompanyId,
  CONSUMER_API_PATH,
  MembershipAnswer,
  Session as SessionSeenByConsumer,
} from "@taimei-code/auth-client/consumer-api";
import { Effect, Layer, Schema } from "effect";
import { dbTest } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import type { Session } from "../../auth";
import type { AuthApi } from "../../auth-service";
import { authLayer } from "../../membership/__tests__/test-layers";
import { consumerApiResponder } from "../consumer-http-api";
import { runtimeServices } from "../spa-http-api";

const P = "consumer-api-";
const { run, cleanup } = dbTest(P);

const AUTH_HOST = "http://auth-host.test";

const authHostWith = (auth: Layer.Layer<AuthApi>) => {
  const respond = consumerApiResponder(Layer.merge(runtimeServices(), auth));
  return {
    session: (headers: Record<string, string>) =>
      Effect.promise(() =>
        respond(new Request(`${AUTH_HOST}${CONSUMER_API_PATH}/session`, { headers })),
      ),
    checkMemberships: (payload: unknown) =>
      Effect.promise(() =>
        respond(
          new Request(`${AUTH_HOST}${CONSUMER_API_PATH}/check-memberships`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
          }),
        ),
      ),
  };
};

const bodyOf = (response: Response) => Effect.promise(() => response.json());

const sessionIn = (response: Response) =>
  bodyOf(response).pipe(Effect.flatMap(Schema.decodeUnknownEffect(SessionSeenByConsumer)));

const answerIn = (response: Response) =>
  bodyOf(response).pipe(Effect.flatMap(Schema.decodeUnknownEffect(MembershipAnswer)));

const statusAndBody = (response: Response) =>
  bodyOf(response).pipe(Effect.map((body) => ({ status: response.status, body })));

const NOT_SIGNED_IN = { status: 401, body: { _tag: "NotSignedIn" } };

const signedInAs = (userId: string) =>
  authLayer(
    () =>
      ({
        user: { id: userId },
        session: { id: `${P}s-${userId}`, expiresAt: new Date("2030-01-01") },
      }) as unknown as Session,
  );

const signedOut = authLayer(() => null);

const SESSION_COOKIE = "__Secure-better-auth.session_token=signed.value%2B";

describe("consumer の API 契約: session", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("ログイン済みの cookie で、user・現在の事業所・その事業所のメンバーの全員・justSignedUp を 1 回で返す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const company = yield* db.seedCompany("c1");
        const caller = yield* db.seedUser("caller", { lastUsedCompanyId: company });
        yield* db.seedMembership(caller.id, company, "ADMIN");
        const member = yield* db.seedUser("m1", { lastUsedCompanyId: company });
        yield* db.seedMembership(member.id, company, "MEMBER");

        const session = yield* authHostWith(signedInAs(caller.id))
          .session({ cookie: SESSION_COOKIE })
          .pipe(Effect.flatMap(sessionIn));

        expect(session.user.id).toBe(caller.id);
        expect(session.currentCompany).toEqual({
          companyId: CompanyId.make(company),
          role: "ADMIN",
        });
        expect(session.members.map(({ userId, role }) => ({ userId, role }))).toEqual(
          expect.arrayContaining([
            { userId: caller.id, role: "ADMIN" },
            { userId: member.id, role: "MEMBER" },
          ]),
        );
        expect(session.members).toHaveLength(2);
        expect(session.justSignedUp).toBe(true);
      }),
    ));

  test("所属の無い user は、現在の事業所が null でメンバーが空になる", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const loner = yield* db.seedUser("loner");

        const session = yield* authHostWith(signedInAs(loner.id))
          .session({ cookie: SESSION_COOKIE })
          .pipe(Effect.flatMap(sessionIn));

        expect(session.currentCompany).toBeNull();
        expect(session.members).toEqual([]);
      }),
    ));

  test("Cookie header の無い要求は、400 ではなく宣言した失敗 NotSignedIn になる", () =>
    run(
      Effect.gen(function* () {
        const seen = yield* authHostWith(signedOut).session({}).pipe(Effect.flatMap(statusAndBody));

        expect(seen).toEqual(NOT_SIGNED_IN);
      }),
    ));

  test("session が指す user が削除されていれば NotSignedIn になる", () =>
    run(
      Effect.gen(function* () {
        const seen = yield* authHostWith(signedInAs(`${P}no-such-user`))
          .session({ cookie: SESSION_COOKIE })
          .pipe(Effect.flatMap(statusAndBody));

        expect(seen).toEqual(NOT_SIGNED_IN);
      }),
    ));
});

describe("consumer の API 契約: checkMemberships", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  const ask = (companyId: string, userIds: readonly string[]) =>
    authHostWith(signedOut).checkMemberships({ companyId, userIds }).pipe(Effect.flatMap(answerIn));

  test("使える事業所では、渡した人のうち所属する人だけを Active で返す", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const company = yield* db.seedCompany("active");
        const member = yield* db.seedUser("a");
        const outsider = yield* db.seedUser("outsider");
        yield* db.seedMembership(member.id, company, "OWNER");

        expect(yield* ask(company, [member.id, outsider.id])).toEqual({
          _tag: "Active",
          memberUserIds: [member.id],
        });
      }),
    ));

  test("削除済みの事業所は Deleted、記録の無い事業所は NotFound で答える", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const deleted = yield* db.seedCompany("deleted");
        yield* db.markCompanyDeleted(deleted);

        expect(yield* ask(deleted, [])).toEqual({ _tag: "Deleted" });
        expect(yield* ask(`cmp_${"x".repeat(24)}`, [])).toEqual({ _tag: "NotFound" });
      }),
    ));

  test("事業所 id の形でない companyId は 400 で断る", () =>
    run(
      Effect.gen(function* () {
        const response = yield* authHostWith(signedOut).checkMemberships({
          companyId: "not-a-company-id",
          userIds: [],
        });

        expect(response.status).toBe(400);
      }),
    ));
});
