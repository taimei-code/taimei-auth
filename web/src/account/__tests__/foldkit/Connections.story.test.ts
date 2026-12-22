import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { given, message, model, story } from "foldkit/story";

import {
  init,
  LoadLinkedAccounts,
  Message,
  type Model,
  update,
} from "../../pages/foldkit/Connections";
import { BETTER_AUTH_FAILURE, whileBetterAuthAnswers } from "../better-auth-answers";

const VISIT = 2;

const ACCOUNT = { id: "a1", providerId: "github", accountId: "12345" };

const listTagOf = (current: Model) => current.list._tag;

describe("連携アカウントの一覧を読む", () => {
  test("開くと better-auth の一覧を読み、読めたら一覧を出す", () => {
    expect(init(VISIT).commands).toMatchObject([{ name: LoadLinkedAccounts.name }]);
    story(
      update,
      given(init(VISIT).model),
      message(Message.SucceededLoadLinkedAccounts({ visit: VISIT, accounts: [ACCOUNT] })),
      model((next) => {
        expect(next.list).toEqual({ _tag: "Loaded", accounts: [ACCOUNT] });
      }),
    );
  });

  test("結果が二重に届いても、最初の結果を保つ", () => {
    story(
      update,
      given(init(VISIT).model),
      message(Message.FailedLoadLinkedAccounts({ visit: VISIT })),
      message(Message.SucceededLoadLinkedAccounts({ visit: VISIT, accounts: [ACCOUNT] })),
      model((next) => {
        expect(listTagOf(next)).toBe("Failed");
      }),
    );
  });

  test("古い画面の結果は、今の画面を変えない", () => {
    story(
      update,
      given(init(VISIT).model),
      message(Message.SucceededLoadLinkedAccounts({ visit: VISIT - 1, accounts: [ACCOUNT] })),
      model((next) => {
        expect(listTagOf(next)).toBe("Loading");
      }),
    );
  });
});

describe("連携アカウントの一覧の要求", () => {
  const load = () => Effect.runPromise(LoadLinkedAccounts({ visit: VISIT }).effect);

  test("better-auth の一覧から、id・連携先・account id だけを持つ", async () => {
    const body = [{ ...ACCOUNT, scopes: ["user"], createdAt: "2026-11-09T09:00:00.000Z" }];
    expect(await whileBetterAuthAnswers({ status: 200, body }, load)).toEqual(
      Message.SucceededLoadLinkedAccounts({ visit: VISIT, accounts: [ACCOUNT] }),
    );
  });

  test("better-auth が失敗の応答を返すと、読み込みの失敗の message にする", async () => {
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(
      Message.FailedLoadLinkedAccounts({ visit: VISIT }),
    );
  });
});
