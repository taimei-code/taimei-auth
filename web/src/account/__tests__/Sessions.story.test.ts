import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { LoadSessions, SessionsMessage, SessionsNoDeps } from "../pages/Sessions";
import { BETTER_AUTH_FAILURE, whileBetterAuthAnswers } from "./better-auth-answers";
import { loadsStartedBeforeIgnoredLateFailure } from "./reopened-page-host";

const SESSION = {
  id: "s1",
  userAgent: "Firefox on Linux",
  ipAddress: "127.0.0.1",
  expiresAtLabel: "2026/11/09 9:00",
};

const listAfter = (
  first: typeof SessionsMessage.Type,
  ...rest: ReadonlyArray<typeof SessionsMessage.Type>
) =>
  runScoped(
    Effect.gen(function* () {
      const s = yield* Story.make(SessionsNoDeps, {});
      s.expectExact(LoadSessions);
      s.resolve(LoadSessions, first);
      for (const result of rest) {
        s.send(result);
      }
      return s.model.list;
    }),
  );

describe("セッションの一覧を読む", () => {
  test("開くと better-auth の一覧を読みに行く", async () => {
    const opened = await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SessionsNoDeps, {});
        s.expectExact(LoadSessions);
        const list = s.model.list;
        s.resolve(LoadSessions, SessionsMessage.FailedLoadSessions());
        return list;
      }),
    );
    expect(opened).toEqual({ _tag: "Loading" });
  });

  test("読めたら一覧を出し、失敗したら失敗にする", async () => {
    expect(await listAfter(SessionsMessage.SucceededLoadSessions({ sessions: [SESSION] }))).toEqual(
      { _tag: "Loaded", sessions: [SESSION] },
    );
    expect(await listAfter(SessionsMessage.FailedLoadSessions())).toEqual({ _tag: "Failed" });
  });

  test("結果が二重に届いても、最初の結果を保つ", async () => {
    expect(
      await listAfter(
        SessionsMessage.SucceededLoadSessions({ sessions: [SESSION] }),
        SessionsMessage.FailedLoadSessions(),
      ),
    ).toEqual({ _tag: "Loaded", sessions: [SESSION] });
    expect(
      await listAfter(
        SessionsMessage.FailedLoadSessions(),
        SessionsMessage.SucceededLoadSessions({ sessions: [SESSION] }),
      ),
    ).toEqual({ _tag: "Failed" });
  });

  test("古い画面の結果は、今の画面を変えない", async () => {
    const loadsStarted = await loadsStartedBeforeIgnoredLateFailure({
      pageLoading: (load) => SessionsNoDeps.pipe(Component.provide(LoadSessions.toLayer(load))),
      lateFailure: SessionsMessage.FailedLoadSessions(),
      currentSuccess: SessionsMessage.SucceededLoadSessions({ sessions: [SESSION] }),
      shownAfterSuccess: SESSION.userAgent,
    });
    expect(loadsStarted).toBe(2);
  });
});

describe("セッションの一覧の要求", () => {
  const load = () => runScoped(LoadSessions.make().effect.pipe(Effect.provide(LoadSessions.layer)));

  test("session の token は持たず、null の user agent と IP address は空の文字にし、期限は日本語の書式の日時にする", async () => {
    const body = [
      {
        id: "s1",
        userAgent: "Firefox on Linux",
        ipAddress: "127.0.0.1",
        expiresAt: "2026-11-09T09:00:00.000Z",
        token: "session-token",
      },
      { id: "s2", userAgent: null, ipAddress: null, expiresAt: "2026-11-10T09:00:00.000Z" },
    ];
    expect(await whileBetterAuthAnswers({ status: 200, body }, load)).toEqual(
      SessionsMessage.SucceededLoadSessions({
        sessions: [
          SESSION,
          { id: "s2", userAgent: "", ipAddress: "", expiresAtLabel: "2026/11/10 9:00" },
        ],
      }),
    );
  });

  test("better-auth が失敗の応答を返すと、読み込みの失敗の message にする", async () => {
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(
      SessionsMessage.FailedLoadSessions(),
    );
  });
});
