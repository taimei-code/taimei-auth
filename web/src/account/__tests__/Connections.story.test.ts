import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { ConnectionsMessage, ConnectionsNoDeps, LoadLinkedAccounts } from "../pages/Connections";
import { BETTER_AUTH_FAILURE, whileBetterAuthAnswers } from "./better-auth-answers";
import { loadsStartedBeforeIgnoredLateFailure } from "./reopened-page-host";

const ACCOUNT = { id: "a1", providerId: "github", accountId: "12345" };

const listAfter = (
  first: typeof ConnectionsMessage.Type,
  ...rest: ReadonlyArray<typeof ConnectionsMessage.Type>
) =>
  runScoped(
    Effect.gen(function* () {
      const s = yield* Story.make(ConnectionsNoDeps, {});
      s.expectExact(LoadLinkedAccounts);
      s.resolve(LoadLinkedAccounts, first);
      for (const result of rest) {
        s.send(result);
      }
      return s.model.list;
    }),
  );

describe("連携アカウントの一覧を読む", () => {
  test("開くと better-auth の一覧を読み、読めたら一覧を出す", async () => {
    expect(
      await listAfter(ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [ACCOUNT] })),
    ).toEqual({ _tag: "Loaded", accounts: [ACCOUNT] });
  });

  test("結果が二重に届いても、最初の結果を保つ", async () => {
    expect(
      await listAfter(
        ConnectionsMessage.FailedLoadLinkedAccounts(),
        ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [ACCOUNT] }),
      ),
    ).toEqual({ _tag: "Failed" });
    expect(
      await listAfter(
        ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [ACCOUNT] }),
        ConnectionsMessage.FailedLoadLinkedAccounts(),
      ),
    ).toEqual({ _tag: "Loaded", accounts: [ACCOUNT] });
  });

  test("古い画面の結果は、今の画面を変えない", async () => {
    const loadsStarted = await loadsStartedBeforeIgnoredLateFailure({
      pageLoading: (load) =>
        ConnectionsNoDeps.pipe(Component.provide(LoadLinkedAccounts.toLayer(load))),
      lateFailure: ConnectionsMessage.FailedLoadLinkedAccounts(),
      currentSuccess: ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [ACCOUNT] }),
      shownAfterSuccess: ACCOUNT.accountId,
    });
    expect(loadsStarted).toBe(2);
  });
});

describe("連携アカウントの一覧の要求", () => {
  const load = () =>
    runScoped(LoadLinkedAccounts.make().effect.pipe(Effect.provide(LoadLinkedAccounts.layer)));

  test("better-auth の一覧から、id・連携先・account id だけを持つ", async () => {
    const body = [{ ...ACCOUNT, scopes: ["user"], createdAt: "2026-11-09T09:00:00.000Z" }];
    expect(await whileBetterAuthAnswers({ status: 200, body }, load)).toEqual(
      ConnectionsMessage.SucceededLoadLinkedAccounts({ accounts: [ACCOUNT] }),
    );
  });

  test("better-auth が失敗の応答を返すと、読み込みの失敗の message にする", async () => {
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(
      ConnectionsMessage.FailedLoadLinkedAccounts(),
    );
  });
});
