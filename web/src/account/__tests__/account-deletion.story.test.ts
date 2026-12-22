import { describe, expect, test } from "bun:test";
import { Effect, Fiber, Option } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";
import { OwnAccountDeletedSignal } from "../own-account-deleted-signal";
import {
  AccountDeletionEvents,
  AccountDeletionMessage,
  AccountDeletionNoDeps,
  DeleteAccount,
} from "../account-deletion";
import { accountDeletionAnswering, LAST_OWNER_TEXT } from "./deleting-account";

const CLOSE_REQUESTS = [
  [
    "キャンセルの操作と閉じる要求 (Esc と閉じるボタン)",
    AccountDeletionMessage.RequestedCloseConfirmation(),
  ],
] as const;

const failedWith = (
  failure: Parameters<typeof AccountDeletionMessage.FailedDeleteAccount>[0]["failure"],
) => AccountDeletionMessage.FailedDeleteAccount({ failure });

const deletionStory = Story.make(AccountDeletionNoDeps, {});

const submittedStory = Effect.map(deletionStory, (s) =>
  s
    .send(AccountDeletionMessage.ClickedDeleteAccount())
    .send(AccountDeletionMessage.ClickedConfirmDeletion())
    .expectExact(DeleteAccount),
);

describe("退会の確認の dialog", () => {
  test("拒まれた後に dialog を開き直すと、前の拒まれた文言を消す", async () => {
    await runScoped(
      Effect.map(submittedStory, (s) => {
        s.resolve(DeleteAccount, failedWith("LastOwner"));
        expect(s.model.maybeFailureText).toEqual(Option.some(LAST_OWNER_TEXT));
        s.send(AccountDeletionMessage.ClickedDeleteAccount());
        expect(s.model.maybeFailureText).toEqual(Option.none());
      }),
    );
  });

  test.each(
    CLOSE_REQUESTS,
  )("%s の後、閉じる animation の間に確定を送っても、退会を送らず状態を変えない", async (_name, close) => {
    await runScoped(
      Effect.map(deletionStory, (s) => {
        s.send(AccountDeletionMessage.ClickedDeleteAccount()).send(close);
        const closing = s.model;
        s.send(AccountDeletionMessage.ClickedConfirmDeletion()).expectExact();
        expect(s.model).toEqual(closing);
      }),
    );
  });

  test("閉じ終わった後は、開き直さない限り確定を送っても退会を送らない", async () => {
    await runScoped(
      Effect.map(deletionStory, (s) => {
        s.send(AccountDeletionMessage.ClickedDeleteAccount())
          .send(AccountDeletionMessage.RequestedCloseConfirmation())
          .send(AccountDeletionMessage.SettledConfirmationClose())
          .send(AccountDeletionMessage.ClickedConfirmDeletion())
          .expectExact();
      }),
    );
  });

  test.each(
    CLOSE_REQUESTS,
  )("送信中は %s を受けず、dialog を開いたままにする", async (_name, close) => {
    await runScoped(
      Effect.map(submittedStory, (s) => {
        const submitting = s.model;
        s.keepPending(DeleteAccount).send(close);
        expect(s.model).toEqual(submitting);
        s.resolve(DeleteAccount, Component.noop);
        expect(s.model).toEqual(submitting);
      }),
    );
  });

  test("退会の失敗ごとに文言を出し、二重に届いた失敗は最初の文言を変えない", async () => {
    for (const [failure, text] of [
      ["LastOwner", LAST_OWNER_TEXT],
      ["NotFound", "退会処理に失敗しました"],
      ["Unexpected", "退会処理に失敗しました"],
      [
        "TimedOut",
        "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。",
      ],
    ] as const) {
      await runScoped(
        Effect.map(submittedStory, (s) => {
          s.resolve(DeleteAccount, failedWith(failure));
          const failed = s.model;
          expect(failed.maybeFailureText).toEqual(Option.some(text));
          s.send(failedWith("LastOwner")).send(failedWith("Unauthorized"));
          expect(s.model).toEqual(failed);
        }),
      );
    }
  });

  test("退会が Unauthorized なら、dialog を送信中のままにして、ログインを求める event を出す", async () => {
    await runScoped(
      Effect.map(submittedStory, (s) => {
        const submitting = s.model;
        s.resolve(DeleteAccount, failedWith("Unauthorized"));
        s.emitted(AccountDeletionEvents.RequiredSignIn());
        expect(s.model).toEqual(submitting);
      }),
    );
  });
});

describe("退会の要求", () => {
  const deletingAccountAnswered = (status: number, body?: object) => {
    const wire = accountDeletionAnswering();
    wire.answerWith(status, body);
    const signOuts: Array<string> = [];
    return runScoped(
      Effect.gen(function* () {
        yield* answeringFetchWith(async ({ url }) => {
          signOuts.push(url);
          return Response.json({ success: true });
        });
        const { raised } = yield* OwnAccountDeletedSignal;
        const signal = yield* Effect.forkScoped(raised);
        const message = yield* DeleteAccount.make().effect.pipe(
          Effect.provide(DeleteAccount.layer),
        );
        yield* Effect.yieldNow;
        return { message, signOuts, raised: signal.pollUnsafe() !== undefined };
      }).pipe(Effect.provide(wire.layer)),
    );
  };

  test("退会が済むと、ログアウトを 1 回送る", async () => {
    expect(await deletingAccountAnswered(200, { ok: true })).toEqual({
      message: Component.noop,
      signOuts: ["/api/auth/sign-out"],
      raised: true,
    });
  });

  test("退会が拒まれると、ログアウトを送らない", async () => {
    expect(await deletingAccountAnswered(409, { _tag: "LastOwner" })).toEqual({
      message: failedWith("LastOwner"),
      signOuts: [],
      raised: false,
    });
  });
});

describe("アカウントが消えた知らせ", () => {
  test("途中で中断しても要求を最後まで走らせ、アカウントが消えた応答の時だけ知らせる", async () => {
    const raisedAfter = (request: Effect.Effect<boolean, string>) =>
      runScoped(
        Effect.gen(function* () {
          const signal = yield* OwnAccountDeletedSignal;
          const raised = yield* Effect.forkScoped(signal.raised);
          const requesting = yield* Effect.forkScoped(
            signal.raisedAfter(request, (isOwnAccountDeleted) => isOwnAccountDeleted),
          );
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(requesting);
          yield* Effect.yieldNow;
          return raised.pollUnsafe() !== undefined;
        }).pipe(Effect.provide(OwnAccountDeletedSignal.layer)),
      );
    const answeredLater = Effect.promise(
      () => new Promise<void>((resolve) => queueMicrotask(resolve)),
    );
    expect(await raisedAfter(Effect.as(answeredLater, true))).toBe(true);
    expect(await raisedAfter(Effect.as(answeredLater, false))).toBe(false);
    expect(await raisedAfter(Effect.andThen(answeredLater, Effect.fail("拒まれた")))).toBe(false);
  });
});
