import { describe, expect, mock, test } from "bun:test";
import { NotSignedIn } from "@taimei-code/auth-client/consumer-api";
import { Effect, Exit, Layer } from "effect";
import type { UserRow } from "@/db/repositories/user";
import type { Session } from "../auth";
import { AuthApiError, DbError } from "../errors";
import {
  authFailing,
  authLayer,
  sessionOf,
  userRepoFailing,
  userRepoLayer,
  userRowOf,
} from "../membership/__tests__/test-layers";
import { checkSession, verifiedUserOf } from "../session-check";
import { recordSentry } from "./sentry-recorder";

const userRow = userRowOf("u1", { revision: 7 });
const session = sessionOf("u1", { revision: 7 });
const sessionOfPreviousEmail = sessionOf("u1", {
  revision: 7,
  email: "previous@example.com",
});

describe("checkSession は有効な session の判定を 1 か所で返す", () => {
  const layerOf = (found: Session | null, users: UserRow[]) =>
    Layer.mergeAll(
      authLayer(() => found),
      userRepoLayer(users),
    );
  const failing = <A>(failure: A) => Exit.fail(failure);

  test.each([
    ["session が無ければ NoSession", layerOf(null, [userRow]), { _tag: "NoSession" }],
    ["user 行の無い user の session は UserDeleted", layerOf(session, []), { _tag: "UserDeleted" }],
    [
      "user 行のある session は、その user 行を持つ Active",
      layerOf(session, [userRow]),
      { _tag: "Active", session, user: userRow },
    ],
  ])("%s", async (_, layer, status) => {
    const exit = await Effect.runPromiseExit(
      checkSession(new Headers()).pipe(Effect.provide(layer)),
    );

    expect<unknown>(exit).toEqual(Exit.succeed(status));
  });

  test.each([
    [
      "getSession の AuthApiError",
      Layer.mergeAll(authFailing("down"), userRepoLayer([userRow])),
      failing(new AuthApiError({ cause: "down" })),
    ],
    [
      "user 行の読み出しの DbError",
      Layer.mergeAll(
        authLayer(() => session),
        userRepoFailing("down"),
      ),
      failing(new DbError({ cause: "down" })),
    ],
  ])("%s はそのまま失敗で返す (握るかどうかは呼び手が決める)", async (_, layer, failed) => {
    const exit = await Effect.runPromiseExit(
      checkSession(new Headers()).pipe(Effect.provide(layer)),
    );

    expect<unknown>(exit).toEqual(failed);
  });
});

describe("verifiedUserOf は確かめた user 行を返すか、NotSignedIn で失敗する", () => {
  const sentry = recordSentry();
  const signOutDone = () => mock((_: Headers) => Effect.succeed(new Headers()));

  const verify = (
    found: Session | null,
    users: UserRow[],
    signOut: (headers: Headers) => Effect.Effect<Headers, AuthApiError> = signOutDone(),
  ) =>
    Effect.runPromiseExit(
      verifiedUserOf(new Headers({ cookie: "c" })).pipe(
        Effect.provide(
          Layer.mergeAll(
            authLayer(() => found, signOut),
            userRepoLayer(users),
          ),
        ),
      ),
    );

  test.each([
    ["session が無い", null, [userRow]],
    ["user 行が無い", session, []],
    ["メールアドレスが session を作った時と違う", sessionOfPreviousEmail, [userRow]],
  ])("%s時は NotSignedIn で失敗する", async (_, found, users) => {
    expect(await verify(found, users)).toEqual(Exit.fail(new NotSignedIn()));
  });

  test.each([
    ["写しが同じ", session],
    ["名前と写真の保存で、session の写しの revision だけが古い", sessionOf("u1", { revision: 3 })],
  ])("%s時は session を終えずに、user 行を返す", async (_, found) => {
    const signOut = signOutDone();

    expect(await verify(found, [userRow], signOut)).toEqual(Exit.succeed(userRow));
    expect(signOut).not.toHaveBeenCalled();
  });

  test("メールアドレスが違う時は、同じ request の header で session を終える", async () => {
    const signOut = signOutDone();

    await verify(sessionOfPreviousEmail, [userRow], signOut);

    expect(signOut.mock.calls.map(([headers]) => headers.get("cookie"))).toEqual(["c"]);
  });

  test("session を終えられなくても NotSignedIn で失敗し、Sentry に consumerApiSession の名前で送る", async () => {
    const signOut = mock((_: Headers) => Effect.fail(new AuthApiError({ cause: "down" })));

    const exit = await verify(sessionOfPreviousEmail, [userRow], signOut);

    expect(exit).toEqual(Exit.fail(new NotSignedIn()));
    expect(sentry.exceptions.map(([, context]) => context?.tags)).toEqual([
      { handler: "consumerApiSession" },
    ]);
  });
});
