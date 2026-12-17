import { describe, expect, mock, test } from "bun:test";
import { NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Effect, Exit, Layer } from "effect";
import type { UserRow } from "@/db/repositories/user";
import type { UserRepo } from "../account/ports";
import type { Session } from "../auth";
import type { AuthApi } from "../auth-service";
import { AuthApiError, DbError } from "../errors";
import {
  authFailing,
  authLayer,
  sessionOf,
  signedIn,
  userRepoFailing,
  userRepoLayer,
  userRowOf,
} from "../membership/__tests__/test-layers";
import { SentryLive } from "../sentry";
import { checkSession, verifiedUserOf } from "../session-check";
import { recordSentry } from "./sentry-recorder";

const userRow = userRowOf("u1", { revision: 7 });

const check = (layer: Layer.Layer<AuthApi | UserRepo>) =>
  Effect.runPromiseExit(checkSession(new Headers()).pipe(Effect.provide(layer)));

describe("checkSession は有効な session の判定を 1 か所で返す", () => {
  test("session が無ければ NoSession", async () => {
    const exit = await check(
      Layer.mergeAll(
        authLayer(() => null),
        userRepoLayer([userRow]),
      ),
    );

    expect(exit).toEqual(Exit.succeed({ _tag: "NoSession" }));
  });

  test("user 行の無い user の session は UserDeleted", async () => {
    const exit = await check(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoLayer([]),
      ),
    );

    expect(Exit.isSuccess(exit) && exit.value._tag).toBe("UserDeleted");
  });

  test("user 行のある session は、その user 行を持つ Active", async () => {
    const exit = await check(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoLayer([userRow]),
      ),
    );

    expect(Exit.isSuccess(exit) && exit.value._tag === "Active" && exit.value.user).toBe(userRow);
  });

  test("getSession の AuthApiError はそのまま失敗で返す (握るかどうかは呼び手が決める)", async () => {
    const exit = await check(Layer.mergeAll(authFailing("down"), userRepoLayer([userRow])));

    expect(exit).toEqual(Exit.fail(new AuthApiError({ cause: "down" })));
  });

  test("user 行の読み出しの DbError はそのまま失敗で返す", async () => {
    const exit = await check(
      Layer.mergeAll(
        authLayer(() => sessionOf("u1")),
        userRepoFailing("down"),
      ),
    );

    expect(exit).toEqual(Exit.fail(new DbError({ cause: "down" })));
  });
});

const verify = (
  session: Session | null,
  users: readonly UserRow[],
  signOut: (headers: Headers) => Effect.Effect<Headers, AuthApiError> = () =>
    Effect.succeed(new Headers()),
) =>
  Effect.runPromiseExit(
    verifiedUserOf(new Headers({ cookie: "c" })).pipe(
      Effect.provide(
        Layer.mergeAll(
          authLayer(() => session, signOut),
          userRepoLayer([...users]),
          SentryLive,
        ),
      ),
    ),
  );

describe("verifiedUserOf は確かめた user 行を返すか、NotSignedIn で失敗する", () => {
  const sentry = recordSentry();

  test.each([
    ["session が無い", null, [userRow]],
    ["user 行が無い", sessionOf("u1", { revision: 7 }), []],
    ["revision が古い", sessionOf("u1", { revision: 3 }), [userRow]],
  ] as const)("%s時は NotSignedIn で失敗する", async (_, session, users) => {
    expect(await verify(session, users)).toEqual(Exit.fail(new NotSignedIn()));
  });

  test("revision が同じ時は session を終えずに、user 行を返す", async () => {
    const signOut = mock((_: Headers) => Effect.succeed(new Headers()));

    expect(await verify(sessionOf("u1", { revision: 7 }), [userRow], signOut)).toEqual(
      Exit.succeed(userRow),
    );
    expect(signOut).not.toHaveBeenCalled();
  });

  test("revision が古い時は、同じ request の header で session を終える", async () => {
    const signOut = mock((_: Headers) => Effect.succeed(new Headers()));

    await verify(sessionOf("u1", { revision: 3 }), [userRow], signOut);

    expect(signOut.mock.calls.map(([headers]) => headers.get("cookie"))).toEqual(["c"]);
  });

  test("session を終えられなくても NotSignedIn で失敗し、Sentry に consumerApiSession の名前で送る", async () => {
    sentry.reset();

    const exit = await verify(sessionOf("u1", { revision: 3 }), [userRow], () =>
      Effect.fail(new AuthApiError({ cause: "down" })),
    );

    expect(exit).toEqual(Exit.fail(new NotSignedIn()));
    expect(sentry.exceptions.map(([, context]) => context?.tags)).toEqual([
      { handler: "consumerApiSession" },
    ]);
  });

  test("試験の signedIn の session と user 行は revision が揃い、user 行を返す", async () => {
    const exit = await Effect.runPromiseExit(
      verifiedUserOf(new Headers({ cookie: "c" })).pipe(
        Effect.provide(Layer.mergeAll(signedIn(), SentryLive)),
      ),
    );

    expect(Exit.isSuccess(exit)).toBe(true);
  });
});
