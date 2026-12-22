import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { given, message, model, story } from "foldkit/story";

import { init, LoadSessions, Message, type Model, update } from "../../pages/foldkit/Sessions";
import { BETTER_AUTH_FAILURE, whileBetterAuthAnswers } from "../better-auth-answers";

const VISIT = 4;

const SESSION = {
  id: "s1",
  userAgent: "Firefox on Linux",
  ipAddress: "127.0.0.1",
  expiresAtLabel: "2026/11/09 9:00",
};

const listTagOf = (current: Model) => current.list._tag;

describe("セッションの一覧を読む", () => {
  test("開くと better-auth の一覧を読みに行く", () => {
    expect(init(VISIT).commands).toMatchObject([
      { name: LoadSessions.name, args: { visit: VISIT } },
    ]);
  });

  test("読めたら一覧を出し、失敗したら失敗にする", () => {
    story(
      update,
      given(init(VISIT).model),
      message(Message.SucceededLoadSessions({ visit: VISIT, sessions: [SESSION] })),
      model((next) => {
        expect(next.list).toEqual({ _tag: "Loaded", sessions: [SESSION] });
      }),
    );
    story(
      update,
      given(init(VISIT).model),
      message(Message.FailedLoadSessions({ visit: VISIT })),
      model((next) => {
        expect(listTagOf(next)).toBe("Failed");
      }),
    );
  });

  test("結果が二重に届いても、最初の結果を保つ", () => {
    story(
      update,
      given(init(VISIT).model),
      message(Message.SucceededLoadSessions({ visit: VISIT, sessions: [SESSION] })),
      message(Message.FailedLoadSessions({ visit: VISIT })),
      model((next) => {
        expect(listTagOf(next)).toBe("Loaded");
      }),
    );
  });

  test("古い画面の結果は、今の画面を変えない", () => {
    story(
      update,
      given(init(VISIT).model),
      message(Message.FailedLoadSessions({ visit: VISIT - 1 })),
      model((next) => {
        expect(listTagOf(next)).toBe("Loading");
      }),
    );
  });
});

describe("セッションの一覧の要求", () => {
  const load = () => Effect.runPromise(LoadSessions({ visit: VISIT }).effect);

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
      Message.SucceededLoadSessions({
        visit: VISIT,
        sessions: [
          SESSION,
          { id: "s2", userAgent: "", ipAddress: "", expiresAtLabel: "2026/11/10 9:00" },
        ],
      }),
    );
  });

  test("better-auth が失敗の応答を返すと、読み込みの失敗の message にする", async () => {
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(
      Message.FailedLoadSessions({ visit: VISIT }),
    );
  });
});
