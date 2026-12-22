import { afterEach, describe, expect, test } from "bun:test";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { Component } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { arrived, heldSpaHttpClient } from "../../shared/__tests__/held-spa-http-client";
import {
  answeringSpaHttpClient,
  replyingSpaHttpClient,
} from "../../shared/__tests__/replying-spa-http-client";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { passkeyFailureText } from "../passkey-failure-messages";
import {
  DeletePasskey,
  loadPasskeyList,
  PasskeyList,
  PasskeySettings,
  PasskeySettingsEvents,
  PasskeySettingsMessage,
  PasskeySettingsNoDeps,
  RegisterPasskey,
} from "../passkey-settings";
import { installPasskeyBrowser, uninstallPasskeyBrowser } from "./passkey-browser";

const wire = replyingSpaHttpClient();

const listed = () =>
  runScoped(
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
    return runScoped(
      RegisterPasskey.make().effect.pipe(
        Effect.provide(RegisterPasskey.layer.pipe(Layer.provide(api.layer))),
      ),
    );
  };

  test("browser でパスキーを作って server に保存できると、登録できたことになる", async () => {
    installPasskeyBrowser(() => Promise.resolve(CREDENTIAL));
    expect(await registrationResult()).toEqual(PasskeySettingsMessage.SucceededRegisterPasskey());
  });

  test("browser の dialog を閉じると、登録を取り消したことになる", async () => {
    installPasskeyBrowser(() => Promise.reject(new DOMException("dismissed", "NotAllowedError")));
    expect(await registrationResult()).toEqual(PasskeySettingsMessage.CancelledRegisterPasskey());
  });

  test("browser がパスキーを作れないと、登録の失敗になる", async () => {
    installPasskeyBrowser(() => Promise.reject(new DOMException("rejected", "SecurityError")));
    expect(await registrationResult()).toEqual(failedRegister("Unexpected"));
  });

  test("削除は押した項目の id の API を呼び、成功すると削除できたことになる", async () => {
    const api = answeringPasskeyApi();
    const result = await runScoped(
      DeletePasskey.make({ passkeyId: "passkey-9" }).effect.pipe(
        Effect.provide(DeletePasskey.layer.pipe(Layer.provide(api.layer))),
      ),
    );
    expect(api.paths).toEqual(["/api/account/passkeys/passkey-9/delete"]);
    expect(result).toEqual(PasskeySettingsMessage.SucceededDeletePasskey());
  });
});

const button = (name: string | RegExp) => HtmlLocator.role("button", { name });

const REGISTER = button("登録する");
const DELETE_BUTTON = button("パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除");
const CONFIRM = button("削除する");
const DIALOG = HtmlLocator.role("dialog", { name: "パスキーの削除" });
const TITLE = HtmlLocator.role("heading", { name: "パスキー" });

const openPasskeys = (api: ReturnType<typeof heldSpaHttpClient>) => {
  const Host = Html.component({
    name: "PasskeyHost",
    props: Schema.Struct({ opening: Schema.String }),
    model: Schema.Null,
    message: PasskeySettingsEvents,
    events: PasskeySettingsEvents,
  })
    .make({
      init: () => null,
      update: {
        Registered: ($, event) => $.emit(event),
        Deleted: ($, event) => $.emit(event),
        Notified: ($, event) => $.emit(event),
        RequiredSignIn: ($, event) => $.emit(event),
        RequiredReauthentication: ($, event) => $.emit(event),
      },
      view: (h) =>
        PasskeySettings(h, {
          key: h.props.opening,
          props: { list: LIST },
          onEmit: {
            Registered: (event) => event,
            Deleted: (event) => event,
            Notified: (event) => event,
            RequiredSignIn: (event) => event,
            RequiredReauthentication: (event) => event,
          },
        }),
    })
    .pipe(Component.provide(api.layer));
  let openings = 1;
  return Effect.map(HtmlPlay.make(Host, { opening: "1" }), (play) => ({
    play,
    reopen: () => {
      openings += 1;
      play.root.setProps({ opening: String(openings) });
    },
  }));
};

const PASSKEY = {
  id: "passkey-1",
  createdAt: DateTime.makeUnsafe("2026-03-04T12:00:00.000Z"),
  maybeLastUsedAt: Option.none(),
  providerName: "パスキー",
};

const LIST = PasskeyList.Shown({ passkeys: [PASSKEY], registrable: true });

const clickedRegister = PasskeySettingsMessage.ClickedRegister();
const clickedDelete = PasskeySettingsMessage.ClickedDelete({ passkey: PASSKEY });
const clickedConfirm = PasskeySettingsMessage.ClickedConfirmDeletion();
const requestedClose = PasskeySettingsMessage.RequestedCloseDeletion();
const settledClose = PasskeySettingsMessage.SettledDeletionClose();
const succeededRegister = PasskeySettingsMessage.SucceededRegisterPasskey();
const cancelledRegister = PasskeySettingsMessage.CancelledRegisterPasskey();
const succeededDelete = PasskeySettingsMessage.SucceededDeletePasskey();

const failedRegister = (
  failure: Parameters<typeof PasskeySettingsMessage.FailedRegisterPasskey>[0]["failure"],
) => PasskeySettingsMessage.FailedRegisterPasskey({ failure });

const failedDelete = (
  failure: Parameters<typeof PasskeySettingsMessage.FailedDeletePasskey>[0]["failure"],
) => PasskeySettingsMessage.FailedDeletePasskey({ failure });

const notified = (failure: Parameters<typeof passkeyFailureText>[0]) =>
  PasskeySettingsEvents.Notified({ tone: "Error", text: passkeyFailureText(failure) });

const passkeyStory = Story.make(PasskeySettingsNoDeps, { list: LIST });

const registeringStory = Effect.map(passkeyStory, (s) =>
  s.send(clickedRegister).expectExact(RegisterPasskey),
);

const confirmingStory = Effect.map(passkeyStory, (s) => s.send(clickedDelete).expectExact());

const deletingStory = Effect.map(confirmingStory, (s) =>
  s.send(clickedConfirm).expectExact(DeletePasskey),
);

describe("パスキーを登録する", () => {
  test("押すと登録を 1 回だけ始め、終わるまでの 2 回目の click は無視する", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        const submitting = s.model;
        expect(submitting.registration._tag).toBe("Registering");
        s.keepPending(RegisterPasskey).send(clickedRegister);
        expect(s.model).toEqual(submitting);
        s.expectExact(RegisterPasskey).resolve(RegisterPasskey, cancelledRegister);
      }),
    );
  });

  test("登録できると、親に読み直しを頼む", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, succeededRegister).emitted(PasskeySettingsEvents.Registered());
        expect(s.model.registration._tag).toBe("Idle");
      }),
    );
  });

  test("取り消すと、何も知らせずに押せる状態へ戻る", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, cancelledRegister);
        expect(s.model.registration._tag).toBe("Idle");
      }),
    );
  });

  test("時間切れで拒まれると、やり直しを促す文言を error で知らせる", async () => {
    expect(passkeyFailureText("PasskeyRejected")).toContain("もう一度登録してください");
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, failedRegister("PasskeyRejected")).emitted(
          notified("PasskeyRejected"),
        );
      }),
    );
  });

  test("古い一覧から押して上限で拒まれると、再読み込みと削除を促す文言を error で知らせ、押せる状態へ戻る", async () => {
    expect(passkeyFailureText("PasskeyLimitReached")).toMatch(/上限.*再読み込み.*削除/);
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, failedRegister("PasskeyLimitReached")).emitted(
          notified("PasskeyLimitReached"),
        );
        expect(s.model.registration._tag).toBe("Idle");
      }),
    );
  });

  test("session が切れていると、ログインし直しを頼む", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, failedRegister("Unauthorized")).emitted(
          PasskeySettingsEvents.RequiredSignIn(),
        );
      }),
    );
  });

  test("再認証が要ると、文言を出さずにログインし直しへ導く", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, failedRegister("ReauthenticationRequired")).emitted(
          PasskeySettingsEvents.RequiredReauthentication(),
        );
        expect(s.model.registration._tag).toBe("Idle");
      }),
    );
  });

  test("二重に届いた登録の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.resolve(RegisterPasskey, succeededRegister).emitted(PasskeySettingsEvents.Registered());
        const done = s.model;
        s.send(succeededRegister)
          .send(failedRegister("Unauthorized"))
          .send(cancelledRegister)
          .expectExact();
        expect(s.model).toEqual(done);
      }),
    );
  });

  test("前の画面の登録の応答は、今の登録を終わらせない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openPasskeys(api);
        yield* play.click(REGISTER);
        yield* arrived;
        reopen();
        yield* play.click(REGISTER);
        yield* arrived;
        api.requests[0]?.answer(Response.json({ _tag: "RateLimited" }, { status: 429 }));
        yield* arrived;
        yield* play.expect(REGISTER).toHaveAttribute("aria-disabled", "true");
        expect(play.root.emitted).toEqual([]);
        expect(api.requests).toHaveLength(2);
        yield* api.answerPending;
      }),
    );
  });
});

describe("パスキーを削除する", () => {
  test("「削除」を押すと確認の dialog を開き、確定するまで削除を送らない", async () => {
    await runScoped(
      Effect.map(confirmingStory, (s) => {
        expect(s.model.confirmation._tag).toBe("Confirming");
      }),
    );
  });

  test("キャンセルすると削除を送らずに dialog を閉じ、閉じた後の確定も削除を送らない", async () => {
    await runScoped(
      Effect.map(confirmingStory, (s) => {
        s.send(requestedClose).expectExact();
        expect(s.model.confirmation._tag).toBe("Closing");
        s.send(settledClose).expectExact();
        expect(s.model.confirmation._tag).toBe("Closed");
        s.send(clickedConfirm).expectExact();
      }),
    );
  });

  test("閉じる要求 (Esc と閉じるボタン) の後、閉じる animation の間に確定を送っても、削除を送らず状態を変えない", async () => {
    await runScoped(
      Effect.map(confirmingStory, (s) => {
        s.send(requestedClose);
        const closing = s.model;
        s.send(clickedConfirm).expectExact();
        expect(s.model).toEqual(closing);
      }),
    );
  });

  test("確定すると押した項目の削除を 1 回だけ送り、待つ間の 2 回目の確定とキャンセルと閉じる要求は無視する", async () => {
    await runScoped(
      Effect.map(deletingStory, (s) => {
        const submitting = s.model;
        s.expectExact(DeletePasskey.make({ passkeyId: PASSKEY.id }))
          .keepPending(DeletePasskey)
          .send(clickedConfirm)
          .send(requestedClose);
        expect(s.model).toEqual(submitting);
        s.expectExact(DeletePasskey)
          .resolve(DeletePasskey, succeededDelete)
          .emitted(PasskeySettingsEvents.Deleted());
      }),
    );
  });

  test("削除できると、dialog が閉じ始めた時に親に読み直しを頼む", async () => {
    await runScoped(
      Effect.map(deletingStory, (s) => {
        s.resolve(DeletePasskey, succeededDelete).emitted(PasskeySettingsEvents.Deleted());
        expect(s.model.confirmation._tag).toBe("Closing");
        s.send(settledClose).resolve(HtmlCommand.Focus, { found: true });
        expect(s.model.confirmation._tag).toBe("Closed");
      }),
    );
  });

  test("見つからずに失敗すると、dialog が閉じ始めた時に再読み込みを促す文言を error で知らせる", async () => {
    expect(passkeyFailureText("NotFound")).toContain("ページを再読み込みしてください");
    await runScoped(
      Effect.map(deletingStory, (s) => {
        s.resolve(DeletePasskey, failedDelete("NotFound")).emitted(notified("NotFound"));
        expect(s.model.confirmation._tag).toBe("Closing");
      }),
    );
  });

  test("削除の途中で session が切れると、dialog が閉じ始めた時にログインし直しを頼む", async () => {
    await runScoped(
      Effect.map(deletingStory, (s) => {
        s.resolve(DeletePasskey, failedDelete("Unauthorized")).emitted(
          PasskeySettingsEvents.RequiredSignIn(),
        );
        expect(s.model.confirmation._tag).toBe("Closing");
      }),
    );
  });

  test("二重に届いた削除の結果は、2 回目には何も変えず、何も知らせない", async () => {
    await runScoped(
      Effect.map(deletingStory, (s) => {
        s.resolve(DeletePasskey, succeededDelete).emitted(PasskeySettingsEvents.Deleted());
        const closing = s.model;
        s.send(succeededDelete).send(failedDelete("Unauthorized")).expectExact();
        expect(s.model).toEqual(closing);
      }),
    );
  });

  test("確認の dialog をキャンセルで閉じ切っても、その間に始まった登録の待ちは解けない", async () => {
    await runScoped(
      Effect.map(confirmingStory, (s) => {
        s.send(requestedClose)
          .send(clickedRegister)
          .expectExact(RegisterPasskey)
          .keepPending(RegisterPasskey)
          .send(settledClose);
        expect(s.model.registration._tag).toBe("Registering");
        s.expectExact(RegisterPasskey).resolve(RegisterPasskey, cancelledRegister);
      }),
    );
  });

  test("前の画面の削除の応答は、今の削除を終わらせない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openPasskeys(api);
        yield* play.click(DELETE_BUTTON);
        yield* play.click(CONFIRM);
        yield* arrived;
        reopen();
        yield* play.click(DELETE_BUTTON);
        yield* play.click(CONFIRM);
        yield* arrived;
        api.requests[0]?.answer(Response.json({ ok: true }));
        yield* arrived;
        yield* play.expect(DIALOG).toExist();
        yield* play.expect(CONFIRM).toHaveAttribute("aria-disabled", "true");
        expect(play.root.emitted).toEqual([]);
        expect(api.requests).toHaveLength(2);
        yield* api.answerPending;
      }),
    );
  });

  test("登録の応答を待つ間は「削除」を押しても dialog を開かず、削除の応答を待つ間は「登録する」を押しても登録を送らない", async () => {
    await runScoped(
      Effect.map(registeringStory, (s) => {
        s.keepPending(RegisterPasskey).send(clickedDelete);
        expect(s.model.confirmation._tag).toBe("Closed");
        s.expectExact(RegisterPasskey).resolve(RegisterPasskey, cancelledRegister);
      }),
    );
    await runScoped(
      Effect.map(deletingStory, (s) => {
        s.keepPending(DeletePasskey).send(clickedRegister);
        expect(s.model.registration._tag).toBe("Idle");
        s.expectExact(DeletePasskey)
          .resolve(DeletePasskey, succeededDelete)
          .emitted(PasskeySettingsEvents.Deleted());
      }),
    );
  });

  test("確認の dialog を出している間に登録が始まったら、終わるまで削除を確定できない", async () => {
    await runScoped(
      Effect.map(confirmingStory, (s) => {
        s.send(clickedRegister)
          .expectExact(RegisterPasskey)
          .keepPending(RegisterPasskey)
          .send(clickedConfirm);
        expect(s.model.confirmation._tag).toBe("Confirming");
        s.expectExact(RegisterPasskey).resolve(RegisterPasskey, cancelledRegister);
      }),
    );
  });
});

describe("削除の dialog が閉じ切った後の focus", () => {
  const closedAfter = (response: Response) =>
    Effect.gen(function* () {
      const api = heldSpaHttpClient();
      const play = yield* HtmlPlay.make(PasskeySettings.pipe(Component.provide(api.layer)), {
        list: LIST,
      });
      yield* play.click(DELETE_BUTTON);
      yield* play.click(CONFIRM);
      yield* arrived;
      api.requests[0]?.answer(response);
      yield* arrived;
      yield* play.expect(DIALOG).toBeAbsent();
      yield* play.expect(TITLE).toBeFocused(false);
      play.root.send(settledClose);
      return play;
    });

  test("削除できると、focus をパスキーの行の見出しへ移す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* closedAfter(Response.json({ ok: true }));
        yield* play.expect(TITLE).toBeFocused();
      }),
    );
  });

  test("削除に失敗した時は、focus をパスキーの行の見出しへ移さない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* closedAfter(Response.json({ _tag: "NotFound" }, { status: 404 }));
        yield* play.expect(TITLE).toBeFocused(false);
      }),
    );
  });
});

describe("画面を離れた後の要求", () => {
  afterEach(uninstallPasskeyBrowser);

  test("登録の途中で画面を離れても、browser で作ったパスキーを server に保存し、保存の要求を中断しない", async () => {
    const api = heldSpaHttpClient();
    const browser = Promise.withResolvers<unknown>();
    installPasskeyBrowser(() => browser.promise);
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openPasskeys(api);
        yield* play.click(REGISTER);
        yield* arrived;
        api.requests[0]?.answer(Response.json(OPTIONS));
        yield* arrived;
        reopen();
        yield* play.expect(REGISTER).toExist();
        browser.resolve(CREDENTIAL);
        yield* arrived;
        expect(api.requests.map(({ path }) => path)).toEqual([
          "/api/account/passkeys/registration-options",
          "/api/account/passkeys",
        ]);
        reopen();
        yield* arrived;
        expect(api.requests[1]?.signal?.aborted).toBe(false);
        yield* api.answerPending;
      }),
    );
  });

  test("削除の途中で画面を離れても、送った削除の要求を中断しない", async () => {
    const api = heldSpaHttpClient();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openPasskeys(api);
        yield* play.click(DELETE_BUTTON);
        yield* play.click(CONFIRM);
        yield* arrived;
        reopen();
        yield* play.expect(DIALOG).toBeAbsent();
        yield* arrived;
        expect(api.requests[0]?.signal?.aborted).toBe(false);
        yield* api.answerPending;
      }),
    );
  });
});
