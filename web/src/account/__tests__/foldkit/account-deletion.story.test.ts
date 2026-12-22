import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";

import { runScoped } from "../../../shared/__tests__/effect-ui-runners";
import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import {
  answeringFetchWith,
  replyingSpaHttpClient,
} from "../../../shared/__tests__/replying-spa-http-client";
import { Dialog } from "../../../shared/foldkit/ui/dialog-view";
import { DeleteAccount, init, isSubmitting, Message, update } from "../../foldkit/account-deletion";

const VISIT = 1;

const CLOSE_REQUESTS = [
  ["キャンセルの操作", Message.ClickedCancelDeletion()],
  [
    "閉じる要求 (Esc と閉じるボタン)",
    Message.GotDialogMessage({ message: Dialog.Message.RequestedClose() }),
  ],
] as const;

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;

describe("退会の確認の dialog", () => {
  test("拒まれた後に dialog を開き直すと、前の拒まれた文言を消す", () => {
    const rejected = update(
      update(
        update(init(VISIT), Message.ClickedDeleteAccount()).model,
        Message.ClickedConfirmDeletion(),
      ).model,
      Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
    ).model;
    expect(rejected.maybeFailureText._tag).toBe("Some");
    expect(update(rejected, Message.ClickedDeleteAccount()).model.maybeFailureText._tag).toBe(
      "None",
    );
  });

  test.each(
    CLOSE_REQUESTS,
  )("%s の後、閉じる animation の間に確定を送っても、退会を送らず状態を変えない", (_name, close) => {
    const closing = update(update(init(VISIT), Message.ClickedDeleteAccount()).model, close).model;
    const confirmed = update(closing, Message.ClickedConfirmDeletion());
    expect(confirmed.commands ?? []).toEqual([]);
    expect(confirmed.model).toEqual(closing);
  });

  test("閉じ終わった後は、開き直さない限り確定を送っても退会を送らない", () => {
    const closed = [
      Message.ClickedDeleteAccount(),
      Message.ClickedCancelDeletion(),
      Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING }),
      Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
    ].reduce((current, each) => update(current, each).model, init(VISIT));
    expect(update(closed, Message.ClickedConfirmDeletion()).commands ?? []).toEqual([]);
  });

  const submitting = () =>
    update(
      update(init(VISIT), Message.ClickedDeleteAccount()).model,
      Message.ClickedConfirmDeletion(),
    ).model;

  test.each(CLOSE_REQUESTS)("送信中は %s を受けず、dialog を開いたままにする", (_name, close) => {
    expect(update(submitting(), close).model).toEqual(submitting());
    expect(isSubmitting(submitting())).toBe(true);
  });

  test("退会の失敗ごとに文言を出し、二重に届いた失敗は最初の文言を変えない", () => {
    for (const [failure, text] of [
      ["LastOwner", "所有者として残っている事業所があります。先に委譲または削除してください。"],
      ["NotFound", "退会処理に失敗しました"],
      ["Unexpected", "退会処理に失敗しました"],
      [
        "TimedOut",
        "応答が時間切れになったため、操作が済んだか確かめられませんでした。ページを再読み込みして確かめてください。",
      ],
    ] as const) {
      const failed = update(
        submitting(),
        Message.FailedDeleteAccount({ visit: VISIT, failure }),
      ).model;
      expect(failed.maybeFailureText).toEqual(Option.some(text));
      expect(
        update(failed, Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" })).model,
      ).toEqual(failed);
    }
  });
});

describe("退会の要求", () => {
  const deletingAccountAnswered = (status: number, body?: object) => {
    const wire = replyingSpaHttpClient();
    wire.answerWith(status, body);
    const signOuts: Array<string> = [];
    return runScoped(
      answeringFetchWith(async ({ url }) => {
        signOuts.push(url);
        return Response.json({ success: true });
      }).pipe(
        Effect.andThen(DeleteAccount({ visit: VISIT }).effect),
        Effect.provide(wire.layer),
        Effect.map((message) => ({ message, signOuts })),
      ),
    );
  };

  test("退会が済むと、ログアウトを 1 回送る", async () => {
    expect((await deletingAccountAnswered(200, { ok: true })).signOuts).toEqual([
      "/api/auth/sign-out",
    ]);
  });

  test("退会が拒まれると、ログアウトを送らない", async () => {
    expect(await deletingAccountAnswered(409, { _tag: "LastOwner" })).toEqual({
      message: Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
      signOuts: [],
    });
  });
});
