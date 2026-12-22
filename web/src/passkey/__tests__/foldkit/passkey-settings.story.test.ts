import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DateTime, Effect, Option } from "effect";

import { FIRST_DIALOG_CLOSING_MESSAGES } from "../../../shared/__tests__/foldkit/dialog-resolvers";
import {
  answeringSpaHttpClient,
  replyingSpaHttpClient,
} from "../../../shared/__tests__/replying-spa-http-client";
import { SpaHttpClient } from "../../../shared/spa-http-client";
import {
  DeletePasskey,
  init,
  loadPasskeyList,
  Message,
  type Model,
  OutMessage,
  RegisterPasskey,
  update,
} from "../../foldkit/passkey-settings";
import * as PasskeySettings from "../../foldkit/passkey-settings";
import {
  installPasskeyBrowser,
  uninstallPasskeyBrowser,
} from "../../../shared/__tests__/passkey-browser";

const VISIT = 3;

const clicked = () => update(init(VISIT), Message.ClickedRegister());

const registering = (): Model => clicked().model;

const CURRENT = { visit: VISIT, requestNumber: 1 };

const wire = replyingSpaHttpClient();

const listed = () =>
  Effect.runPromise(
    SpaHttpClient.use((client) => loadPasskeyList(client.passkey)).pipe(Effect.provide(wire.layer)),
  );

describe("一覧を読む", () => {
  test("1 本以上なら、一覧を出す状態になる", async () => {
    wire.answerWith(200, {
      passkeys: [
        {
          id: "p1",
          created_at: "2026-01-02T03:04:05.000Z",
          last_used_at: null,
          provider_name: null,
        },
      ],
    });
    const list = await listed();
    expect(list).toMatchObject({ _tag: "Shown", registrable: false });
  });

  test("WebAuthn の無い browser では、0 本でも一覧を出し、登録の操作を出さない状態になる", async () => {
    Reflect.deleteProperty(globalThis, "PublicKeyCredential");
    wire.answerWith(200, { passkeys: [] });
    expect(await listed()).toMatchObject({
      _tag: "Shown",
      registrable: false,
    });
  });

  test("通信に失敗して読めない時は、取得できなかった状態になり、画面全体を失敗にしない", async () => {
    wire.failToConnect();
    expect((await listed())._tag).toBe("Failed");
  });

  test("パスキーに対応する browser では登録できる状態になり、提供元の名前と最後に使った日を読む。提供元の名前が無い項目は「パスキー」と呼ぶ", async () => {
    installPasskeyBrowser(() => Promise.resolve({}));
    wire.answerWith(200, {
      passkeys: [
        {
          id: "p1",
          created_at: "2026-01-02T03:04:05.000Z",
          last_used_at: "2026-05-06T03:00:00.000Z",
          provider_name: "Google パスワードマネージャー",
        },
        {
          id: "p2",
          created_at: "2026-01-02T03:04:05.000Z",
          last_used_at: null,
          provider_name: null,
        },
      ],
    });
    const list = await listed().finally(uninstallPasskeyBrowser);
    expect(list).toMatchObject({
      _tag: "Shown",
      registrable: true,
      passkeys: [
        {
          providerName: "Google パスワードマネージャー",
          maybeLastUsedAt: Option.some(DateTime.makeUnsafe("2026-05-06T03:00:00.000Z")),
        },
        { providerName: "パスキー", maybeLastUsedAt: Option.none() },
      ],
    });
  });
});

const OPTIONS = {
  rp: { name: "taimei" },
  user: { id: "dXNlcg", name: "me@example.test", displayName: "me@example.test" },
  challenge: "Y2hhbGxlbmdl",
  pubKeyCredParams: [],
};

const CREDENTIAL = {
  id: "Y3JlZGVudGlhbA",
  rawId: "Y3JlZGVudGlhbA",
  type: "public-key",
  response: { clientDataJSON: "e30", attestationObject: "YXR0" },
  clientExtensionResults: {},
};

const answeringPasskeyApi = () => {
  const paths: Array<string> = [];
  const layer = answeringSpaHttpClient((url) => {
    paths.push(url.pathname);
    return Response.json(url.pathname.endsWith("/registration-options") ? OPTIONS : { ok: true });
  });
  return { paths, layer };
};

describe("browser と server の結果を写す", () => {
  afterEach(uninstallPasskeyBrowser);

  const registrationResult = () => {
    const api = answeringPasskeyApi();
    return Effect.runPromise(RegisterPasskey(CURRENT).effect.pipe(Effect.provide(api.layer)));
  };

  test("browser でパスキーを作って server に保存できると、登録できたことになる", async () => {
    installPasskeyBrowser(() => Promise.resolve(CREDENTIAL));
    expect(await registrationResult()).toEqual(Message.SucceededRegisterPasskey(CURRENT));
  });

  test("browser の dialog を閉じると、登録を取り消したことになる", async () => {
    installPasskeyBrowser(() => Promise.reject(new DOMException("dismissed", "NotAllowedError")));
    expect(await registrationResult()).toEqual(Message.CancelledRegisterPasskey(CURRENT));
  });

  test("削除は押した項目の id の API を呼び、成功すると削除できたことになる", async () => {
    const api = answeringPasskeyApi();
    const result = await Effect.runPromise(
      DeletePasskey({ ...CURRENT, passkeyId: "passkey-9" }).effect.pipe(Effect.provide(api.layer)),
    );
    expect(api.paths).toEqual(["/api/account/passkeys/passkey-9/delete"]);
    expect(result).toEqual(Message.SucceededDeletePasskey(CURRENT));
  });
});

describe("パスキーを登録する", () => {
  test("押すと登録を 1 回だけ始め、終わるまでの 2 回目の click は無視する", () => {
    const first = clicked();
    expect(first.commands).toMatchObject([{ name: RegisterPasskey.name }]);
    expect(PasskeySettings.isSubmitting(first.model)).toBe(true);
    expect(update(first.model, Message.ClickedRegister()).commands ?? []).toEqual([]);
  });

  test("登録できると、親に読み直しを頼む", () => {
    const done = update(registering(), Message.SucceededRegisterPasskey(CURRENT));
    expect(done.outMessage).toEqual(OutMessage.Registered());
    expect(PasskeySettings.isSubmitting(done.model)).toBe(false);
  });

  test("取り消すと、何も知らせずに押せる状態へ戻る", () => {
    const cancelled = update(registering(), Message.CancelledRegisterPasskey(CURRENT));
    expect(cancelled.outMessage).toBeUndefined();
    expect(PasskeySettings.isSubmitting(cancelled.model)).toBe(false);
  });

  test("時間切れで拒まれると、やり直しを促す文言を error で知らせる", () => {
    const failed = update(
      registering(),
      Message.FailedRegisterPasskey({ ...CURRENT, failure: "PasskeyRejected" }),
    );
    expect(failed.outMessage).toMatchObject({
      _tag: "Notified",
      tone: "Error",
      text: expect.stringContaining("もう一度登録してください"),
    });
  });

  test("古い一覧から押して上限で拒まれると、再読み込みと削除を促す文言を error で知らせ、押せる状態へ戻る", () => {
    const failed = update(
      registering(),
      Message.FailedRegisterPasskey({ ...CURRENT, failure: "PasskeyLimitReached" }),
    );
    expect(failed.outMessage).toMatchObject({
      _tag: "Notified",
      tone: "Error",
      text: expect.stringMatching(/上限.*再読み込み.*削除/),
    });
    expect(PasskeySettings.isSubmitting(failed.model)).toBe(false);
  });

  test("session が切れていると、ログインし直しを頼む", () => {
    const failed = update(
      registering(),
      Message.FailedRegisterPasskey({ ...CURRENT, failure: "Unauthorized" }),
    );
    expect(failed.outMessage).toEqual(OutMessage.RequiredSignIn());
  });

  test("再認証が要ると、文言を出さずにログインし直しへ導く", () => {
    const failed = update(
      registering(),
      Message.FailedRegisterPasskey({ ...CURRENT, failure: "ReauthenticationRequired" }),
    );
    expect(failed.outMessage).toEqual(OutMessage.RequiredReauthentication());
    expect(PasskeySettings.isSubmitting(failed.model)).toBe(false);
  });

  test("前の画面の登録の応答は、今の登録を終わらせない", () => {
    const stale = update(
      registering(),
      Message.SucceededRegisterPasskey({ visit: VISIT - 1, requestNumber: 1 }),
    );
    expect(stale.outMessage).toBeUndefined();
    expect(PasskeySettings.isSubmitting(stale.model)).toBe(true);
  });
});

const PASSKEY = {
  id: "passkey-1",
  createdAt: DateTime.makeUnsafe("2026-03-04T03:00:00.000Z"),
  maybeLastUsedAt: Option.none(),
  providerName: "パスキー",
};

const send = (current: Model, ...messages: ReadonlyArray<Message>): Model =>
  messages.reduce((next, each) => update(next, each).model, current);

const confirming = (): Model =>
  update(init(VISIT), Message.ClickedDelete({ passkey: PASSKEY })).model;

const confirmed = () => update(confirming(), Message.ClickedConfirmDeletion());

const deleting = (): Model => confirmed().model;

const [DIALOG_PAINTED_CLOSING, DIALOG_ENDED_CLOSING] = FIRST_DIALOG_CLOSING_MESSAGES;

const afterDialogClosed = (closing: Model) =>
  update(
    send(closing, Message.GotDialogMessage({ message: DIALOG_PAINTED_CLOSING })),
    Message.GotDialogMessage({ message: DIALOG_ENDED_CLOSING }),
  );

const requestsDeletion = (commands: ReadonlyArray<{ name: string }> | undefined): boolean =>
  (commands ?? []).some((command) => command.name === DeletePasskey.name);

describe("パスキーを削除する", () => {
  test("「削除」を押すと確認の dialog を開き、確定するまで削除を送らない", () => {
    const opened = update(init(VISIT), Message.ClickedDelete({ passkey: PASSKEY }));
    expect(opened.model.confirmation.dialog.isOpen).toBe(true);
    expect(requestsDeletion(opened.commands)).toBe(false);
  });

  test("キャンセルすると削除を送らずに dialog を閉じ、閉じた後の確定も削除を送らない", () => {
    const cancelled = update(confirming(), Message.ClickedCancelDeletion());
    expect(cancelled.model.confirmation.dialog.isOpen).toBe(false);
    expect(requestsDeletion(cancelled.commands)).toBe(false);
    expect(
      requestsDeletion(update(cancelled.model, Message.ClickedConfirmDeletion()).commands),
    ).toBe(false);
  });

  test("閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に確定を送っても、削除を送らず状態を変えない", () => {
    const closing = update(
      confirming(),
      Message.GotDialogMessage({ message: { _tag: "RequestedClose" } }),
    ).model;
    const confirmedAgain = update(closing, Message.ClickedConfirmDeletion());
    expect(confirmedAgain.commands ?? []).toEqual([]);
    expect(confirmedAgain.model).toEqual(closing);
  });

  test("確定すると押した項目の削除を 1 回だけ送り、待つ間の 2 回目の確定とキャンセルと閉じる要求は無視する", () => {
    const first = confirmed();
    expect(first.commands).toMatchObject([
      { name: DeletePasskey.name, args: { passkeyId: PASSKEY.id } },
    ]);
    expect(update(first.model, Message.ClickedConfirmDeletion()).commands ?? []).toEqual([]);
    expect(
      update(first.model, Message.ClickedCancelDeletion()).model.confirmation.dialog.isOpen,
    ).toBe(true);
    expect(
      update(first.model, Message.GotDialogMessage({ message: { _tag: "RequestedClose" } })).model
        .confirmation.dialog.isOpen,
    ).toBe(true);
  });

  test("削除できると、dialog が閉じ切ってから親に読み直しを頼む", () => {
    const closing = update(deleting(), Message.SucceededDeletePasskey(CURRENT));
    expect(closing.outMessage).toBeUndefined();
    const closed = afterDialogClosed(closing.model);
    expect(closed.outMessage).toEqual(OutMessage.Deleted());
    expect(PasskeySettings.isSubmitting(closed.model)).toBe(false);
  });

  test("見つからずに失敗すると、dialog が閉じ切ってから再読み込みを促す文言を error で知らせる", () => {
    const closing = update(
      deleting(),
      Message.FailedDeletePasskey({ ...CURRENT, failure: "NotFound" }),
    );
    expect(closing.outMessage).toBeUndefined();
    expect(afterDialogClosed(closing.model).outMessage).toMatchObject({
      _tag: "Notified",
      tone: "Error",
      text: expect.stringContaining("ページを再読み込みしてください"),
    });
  });

  test("削除の途中で session が切れると、dialog が閉じ切ってからログインし直しを頼む", () => {
    const closing = update(
      deleting(),
      Message.FailedDeletePasskey({ ...CURRENT, failure: "Unauthorized" }),
    );
    expect(afterDialogClosed(closing.model).outMessage).toEqual(OutMessage.RequiredSignIn());
  });

  test("確認の dialog をキャンセルで閉じ切っても、その間に始まった登録の待ちは解けない", () => {
    const cancelled = update(confirming(), Message.ClickedCancelDeletion()).model;
    const registeringWhileClosing: Model = { ...cancelled, registration: { _tag: "Registering" } };
    expect(PasskeySettings.isSubmitting(afterDialogClosed(registeringWhileClosing).model)).toBe(
      true,
    );
  });

  test("前の画面の削除の応答は、今の削除を終わらせない", () => {
    const stale = update(
      deleting(),
      Message.SucceededDeletePasskey({ visit: VISIT - 1, requestNumber: 1 }),
    );
    expect(PasskeySettings.isSubmitting(stale.model)).toBe(true);
    expect(stale.model.confirmation.dialog.isOpen).toBe(true);
    expect(afterDialogClosed(stale.model).outMessage).toBeUndefined();
  });

  test("登録の応答を待つ間は「削除」を押しても dialog を開かず、削除の応答を待つ間は「登録する」を押しても登録を送らない", () => {
    expect(
      update(registering(), Message.ClickedDelete({ passkey: PASSKEY })).model.confirmation.dialog
        .isOpen,
    ).toBe(false);
    expect(update(deleting(), Message.ClickedRegister()).commands ?? []).toEqual([]);
  });
});

describe("削除の dialog が閉じ切った後の focus", () => {
  const TITLE_SELECTOR = "#passkey-title";
  const STUBBED_GLOBALS = [
    "HTMLElement",
    "HTMLDialogElement",
    "requestAnimationFrame",
    "document",
  ] as const;
  const originals = STUBBED_GLOBALS.map((key) => [key, Reflect.get(globalThis, key)] as const);
  let focused: Array<string> = [];

  class StubElement {
    constructor(readonly selector: string) {}
    focus() {
      focused.push(this.selector);
    }
    hasAttribute() {
      return true;
    }
    setAttribute() {}
  }

  beforeEach(() => {
    focused = [];
    Object.assign(globalThis, {
      HTMLElement: StubElement,
      HTMLDialogElement: class {},
      requestAnimationFrame: (callback: () => void) => queueMicrotask(callback),
      document: { querySelector: (selector: string) => new StubElement(selector) },
    });
  });

  afterEach(() => {
    for (const [key, original] of originals) {
      if (original === undefined) {
        Reflect.deleteProperty(globalThis, key);
      } else {
        Reflect.set(globalThis, key, original);
      }
    }
  });

  const focusedAfterClosing = async (response: Message) => {
    const closed = afterDialogClosed(update(deleting(), response).model);
    const commands = closed.commands ?? [];
    expect(commands).not.toEqual([]);
    await Effect.runPromise(
      Effect.forEach(commands, ({ effect }) => effect).pipe(Effect.provide(wire.layer)),
    );
    return focused;
  };

  test("削除できると、focus をパスキーの行の見出しへ移す", async () => {
    expect(await focusedAfterClosing(Message.SucceededDeletePasskey(CURRENT))).toEqual([
      TITLE_SELECTOR,
    ]);
  });

  test("削除に失敗した時は、focus をパスキーの行の見出しへ移さない", async () => {
    expect(
      await focusedAfterClosing(Message.FailedDeletePasskey({ ...CURRENT, failure: "NotFound" })),
    ).toEqual([]);
  });
});
