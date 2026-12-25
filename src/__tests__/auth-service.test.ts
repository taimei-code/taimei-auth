import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { Effect } from "effect";
import { auth } from "../auth";
import { AuthApi, SessionRejected } from "../auth-service";
import { AuthApiLive } from "../auth-wiring";
import { AuthApiError, isBoundaryError } from "../errors";

const run = <A, E>(program: Effect.Effect<A, E, AuthApi>) =>
  Effect.runPromise(Effect.provide(program, AuthApiLive));

const getSession = AuthApi.use((authApi) => authApi.getSession(new Headers()));
const revoke = AuthApi.use((authApi) => authApi.revokeOtherSessions(new Headers()));

afterEach(() => mock.restore());

describe("AuthApiLive", () => {
  test("better-auth の getSession が同期 throw しても defect にせず AuthApiError で返す", async () => {
    const cause = new Error("sync throw simulating expired session lookup");
    spyOn(auth.api, "getSession").mockImplementation(
      Object.assign(() => {
        throw cause;
      }, auth.api.getSession),
    );

    const failure = await run(Effect.flip(getSession));

    expect(failure).toBeInstanceOf(AuthApiError);
    expect(failure.cause).toBe(cause);
  });

  test("signInMagicLink は email と callbackURL を better-auth へそのまま渡す", async () => {
    const input = { email: "invitee@example.com", callbackURL: "http://localhost/auth/accept" };
    const signIn = spyOn(auth.api, "signInMagicLink").mockResolvedValue({ status: true });

    await run(AuthApi.use((authApi) => authApi.signInMagicLink(input)));

    expect(signIn.mock.calls).toMatchObject([[{ body: input }]]);
  });
});

describe("AuthApiLive.revokeOtherSessions", () => {
  test("session cookie の無い Headers は better-auth に拒否され SessionRejected になる", async () => {
    expect(await run(Effect.flip(revoke))).toBeInstanceOf(SessionRejected);
  });

  test.each([
    ["plain Error", new Error("down")],
    ["code が FORBIDDEN", { body: { code: "FORBIDDEN" } }],
    ["code が 42", { body: { code: 42 } }],
    ["body が無い", { body: undefined }],
    ["null", null],
  ])("%s の throw は AuthApiError のままで、cause も同じ", async (_, thrown) => {
    spyOn(auth.api, "revokeOtherSessions").mockRejectedValue(thrown);

    const failure = await run(Effect.flip(revoke));

    expect(failure).toBeInstanceOf(AuthApiError);
    if (failure instanceof AuthApiError) expect(failure.cause).toBe(thrown);
  });

  test.each([
    [
      "返った headers をそのまま",
      { status: true, headers: new Headers({ "set-cookie": "a=1" }) },
      ["a=1"],
    ],
    ["headers が無ければ空の Headers を", { status: true }, []],
  ])("成功時は%s返す", async (_, resolved, cookies) => {
    spyOn(auth.api, "revokeOtherSessions").mockResolvedValue(resolved);

    expect((await run(revoke)).getSetCookie()).toEqual(cookies);
  });

  test("SessionRejected は境界の失敗 (500 と Sentry の対象) に含まれない", () => {
    expect(isBoundaryError(new SessionRejected())).toBe(false);
  });
});
