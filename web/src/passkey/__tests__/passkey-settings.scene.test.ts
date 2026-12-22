import { describe, test } from "bun:test";
import { DateTime, Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { replyingSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import { keptWhileClosing, settledClosed } from "../../shared/__tests__/settled-dialog";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import {
  DeletePasskey,
  PasskeyList,
  PasskeySettings,
  PasskeySettingsEvents,
  PasskeySettingsMessage,
  PasskeySettingsNoDeps,
  RegisterPasskey,
} from "../passkey-settings";

const PASSKEY = {
  id: "passkey-1",
  createdAt: DateTime.makeUnsafe("2026-03-04T12:00:00.000Z"),
  maybeLastUsedAt: Option.none(),
  providerName: "パスキー",
};

type Listed = Parameters<typeof PasskeyList.Shown>[0]["passkeys"];

const shown = (passkeys: Listed, registrable: boolean) =>
  PasskeyList.Shown({ passkeys, registrable });

const listing = (count: number, registrable: boolean) =>
  shown(
    Array.from({ length: count }, (_, index) => ({ ...PASSKEY, id: `passkey-${index}` })),
    registrable,
  );

const TWO = shown(
  [
    PASSKEY,
    {
      id: "passkey-2",
      createdAt: DateTime.makeUnsafe("2026-07-08T12:00:00.000Z"),
      maybeLastUsedAt: Option.none(),
      providerName: "Second",
    },
  ],
  true,
);

const button = (name: string) => HtmlLocator.role("button", { name });

const TITLE = HtmlLocator.role("heading", { name: "パスキー" });
const REGISTER = button("登録する");
const DELETE_BUTTON = button("パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除");
const SECOND_DELETE_BUTTON = button(
  "Second、登録日 2026/07/08、最後に使った日 未使用 のパスキーを削除",
);
const CANCEL = button("キャンセル");
const CONFIRM = button("削除する");
const CLOSE = button("閉じる");
const DIALOG = HtmlLocator.role("dialog", { name: "パスキーの削除" });
const ALERT = HtmlLocator.role("alert");
const SPINNER_IN_REGISTER = Locator.inside(REGISTER, Locator.className("animate-spin"));
const SPINNER_IN_CONFIRM = Locator.inside(CONFIRM, Locator.className("animate-spin"));

const blocked = (locator: Locator.Locator) =>
  Locator.and(locator, Locator.attr("aria-disabled", "true"));

const part = (list: PasskeyList) => HtmlScene.make(PasskeySettingsNoDeps, { list });

const played = (list: PasskeyList) => {
  const wire = replyingSpaHttpClient();
  wire.neverAnswer();
  return HtmlPlay.make(PasskeySettings.pipe(Component.provide(wire.layer)), { list });
};

describe("パスキーの行", () => {
  test("「パスキー」の見出しと、パスキーでできることの説明を出す", async () => {
    await runScoped(
      Effect.map(part(listing(0, true)), (s) => {
        s.expect(TITLE)
          .toHaveAttribute("id", "passkey-title")
          .expect(Locator.text("指紋・顔認証・PIN でログインできます"))
          .toExist();
      }),
    );
  });

  test("一覧を読む間は何も描かない", async () => {
    await runScoped(
      Effect.map(part(PasskeyList.Loading()), (s) => {
        s.expect(TITLE)
          .toBeAbsent()
          .expect(Locator.tag("li"))
          .toBeAbsent()
          .expect(Locator.tag("button"))
          .toBeAbsent();
      }),
    );
  });

  test("登録できる 0 本の時は、無いことと「登録する」を出す", async () => {
    await runScoped(
      Effect.map(part(listing(0, true)), (s) => {
        s.expect(Locator.text("登録したパスキーはありません")).toExist().expect(REGISTER).toExist();
      }),
    );
  });

  test("登録できれば「登録する」を出し、押すと確認コードを求めずに登録を始める", async () => {
    await runScoped(
      Effect.map(part(listing(1, true)), (s) => {
        s.expect(blocked(REGISTER))
          .toBeAbsent()
          .expect(SPINNER_IN_REGISTER)
          .toBeAbsent()
          .click(REGISTER)
          .expectExact(RegisterPasskey)
          .expect(HtmlLocator.role("textbox", { name: "確認コード" }))
          .toBeAbsent()
          .resolve(RegisterPasskey, PasskeySettingsMessage.CancelledRegisterPasskey());
      }),
    );
  });

  test("一覧の各項目に登録日と最後に使った日を出し、使っていないパスキーは最後に使った日を「未使用」と出す", async () => {
    const list = shown(
      [
        {
          ...PASSKEY,
          maybeLastUsedAt: Option.some(DateTime.makeUnsafe("2026-05-06T12:00:00.000Z")),
        },
        {
          ...PASSKEY,
          id: "passkey-unused",
          createdAt: DateTime.makeUnsafe("2026-07-08T12:00:00.000Z"),
        },
      ],
      true,
    );
    await runScoped(
      Effect.map(part(list), (s) => {
        s.expect(Locator.text("登録日 2026/03/04"))
          .toExist()
          .expect(Locator.text("最後に使った日 2026/05/06"))
          .toExist()
          .expect(Locator.text("登録日 2026/07/08"))
          .toExist()
          .expect(Locator.text("最後に使った日 未使用"))
          .toExist();
      }),
    );
  });

  const LIMIT_NOTICE =
    "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。";

  test("10 本ある時は「登録する」を押せず、理由と削除を促す文言を出して「登録する」の説明に結ぶ", async () => {
    await runScoped(
      Effect.map(part(listing(10, true)), (s) => {
        s.expect(blocked(REGISTER))
          .toExist()
          .expect(REGISTER)
          .toHaveAttribute("aria-describedby", "passkey-limit-notice")
          .expect(Locator.attr("id", "passkey-limit-notice"))
          .toHaveText(LIMIT_NOTICE);
      }),
    );
  });

  test("9 本の時は「登録する」を押せ、上限の文言を出さない", async () => {
    await runScoped(
      Effect.map(part(listing(9, true)), (s) => {
        s.expect(blocked(REGISTER)).toBeAbsent().expect(Locator.text(LIMIT_NOTICE)).toBeAbsent();
      }),
    );
  });

  test("10 本あっても、登録できない時は「登録する」も上限の文言も出さない", async () => {
    await runScoped(
      Effect.map(part(listing(10, false)), (s) => {
        s.expect(REGISTER).toBeAbsent().expect(Locator.text(LIMIT_NOTICE)).toBeAbsent();
      }),
    );
  });

  test("一覧を読めない時は、パスキーの行に取得できなかった旨を alert で出す", async () => {
    await runScoped(
      Effect.map(part(PasskeyList.Failed({ failure: "Unexpected" })), (s) => {
        s.expect(TITLE)
          .toExist()
          .expect(ALERT)
          .toHaveText("パスキーの一覧を取得できませんでした。")
          .expect(REGISTER)
          .toBeAbsent();
      }),
    );
  });

  test("一覧の読み出しが時間切れで終わった時は、パスキーの行に時間切れで取得できなかった旨を alert で出す", async () => {
    await runScoped(
      Effect.map(part(PasskeyList.Failed({ failure: "TimedOut" })), (s) => {
        s.expect(ALERT).toHaveText(
          "パスキーの一覧を取得できませんでした。応答が時間切れになりました。ページを再読み込みしてください。",
        );
      }),
    );
  });

  test("登録の応答を待つ間は、「登録する」を送信中の表示にして押せなくし、どの項目の「削除」も押せない", async () => {
    await runScoped(
      Effect.map(part(TWO), (s) => {
        s.expect(blocked(DELETE_BUTTON))
          .toBeAbsent()
          .expect(blocked(SECOND_DELETE_BUTTON))
          .toBeAbsent()
          .click(REGISTER)
          .expectExact(RegisterPasskey)
          .expect(blocked(REGISTER))
          .toExist()
          .expect(SPINNER_IN_REGISTER)
          .toExist()
          .expect(blocked(DELETE_BUTTON))
          .toExist()
          .expect(blocked(SECOND_DELETE_BUTTON))
          .toExist()
          .resolve(RegisterPasskey, PasskeySettingsMessage.CancelledRegisterPasskey());
      }),
    );
  });
});

describe("パスキーの削除", () => {
  test("登録できない時も、各項目に登録日と最後に使った日を名前に含む「削除」を出す", async () => {
    await runScoped(
      Effect.map(part(listing(1, false)), (s) => {
        s.expect(DELETE_BUTTON).toExist().expect(REGISTER).toBeAbsent();
      }),
    );
  });

  test("提供元の名前がある項目の「削除」は、名前に提供元を含む", async () => {
    await runScoped(
      Effect.map(
        part(shown([{ ...PASSKEY, providerName: "Google パスワードマネージャー" }], false)),
        (s) => {
          s.expect(Locator.text("Google パスワードマネージャー"))
            .toExist()
            .expect(
              button(
                "Google パスワードマネージャー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除",
              ),
            )
            .toExist();
        },
      ),
    );
  });

  test("「削除」を押すと、提供元と登録日と最後に使った日で対象を示す確認の dialog を出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* played(listing(1, false));
        yield* play.expect(DIALOG).toBeAbsent();
        yield* play.click(DELETE_BUTTON);
        yield* play.expect(DIALOG).toExist();
        yield* play
          .expect(
            Locator.text(
              "パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除します。削除すると、このパスキーではログインできなくなります。",
            ),
          )
          .toExist();
        yield* play.expect(blocked(CANCEL)).toBeAbsent();
        yield* play.expect(blocked(CONFIRM)).toBeAbsent();
        yield* play.expect(SPINNER_IN_CONFIRM).toBeAbsent();
        yield* play.click(CLOSE);
        yield* play.expect(DIALOG).toBeAbsent();
      }),
    );
  });

  test("削除の応答を待つ間は、「削除する」を送信中の表示にして押せなくし、「キャンセル」と「登録する」とどの項目の「削除」も押せない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const story = yield* Story.make(PasskeySettingsNoDeps, { list: TWO });
        const deleting = story
          .send(PasskeySettingsMessage.ClickedDelete({ passkey: PASSKEY }))
          .send(PasskeySettingsMessage.ClickedConfirmDeletion()).model;
        story
          .resolve(DeletePasskey, PasskeySettingsMessage.SucceededDeletePasskey())
          .emitted(PasskeySettingsEvents.Deleted());
        const s = yield* part(TWO);
        s.given(deleting)
          .expect(blocked(REGISTER))
          .toExist()
          .expect(SPINNER_IN_REGISTER)
          .toBeAbsent()
          .expect(blocked(DELETE_BUTTON))
          .toExist()
          .expect(blocked(SECOND_DELETE_BUTTON))
          .toExist();
      }),
    );
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* played(TWO);
        yield* play.click(DELETE_BUTTON);
        yield* play.click(CONFIRM);
        yield* play.expect(CONFIRM).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(SPINNER_IN_CONFIRM).toExist();
        yield* play.expect(CANCEL).toHaveAttribute("aria-disabled", "true");
        yield* play.expect(CLOSE).toBeDisabled();
        yield* advanceClock(SPA_RESPONSE_LIMIT);
      }),
    );
  });

  test("削除できた後、閉じる animation が終わるまで対象の説明を描き、終わると消して見出しへ focus を移す", async () => {
    await runScoped(
      Effect.map(part(listing(1, false)), (s) => {
        const target = Locator.text(
          "パスキー、登録日 2026/03/04、最後に使った日 未使用 のパスキーを削除します。削除すると、このパスキーではログインできなくなります。",
        );
        s.click(DELETE_BUTTON)
          .click(CONFIRM)
          .resolve(DeletePasskey, PasskeySettingsMessage.SucceededDeletePasskey())
          .emitted(PasskeySettingsEvents.Deleted());
        keptWhileClosing(s, "passkey-deletion").expect(target).toExist();
        settledClosed(s, "passkey-deletion")
          .resolve(HtmlCommand.Focus, { found: true })
          .expect(target)
          .toBeAbsent();
      }),
    );
  });

  test("確認の dialog を出している間に一覧を読めなくなっても、dialog は出たままで閉じられる", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* played(listing(1, false));
        yield* play.click(DELETE_BUTTON);
        play.root.setProps({ list: PasskeyList.Failed({ failure: "Unexpected" }) });
        yield* play.expect(ALERT).toExist();
        yield* play.expect(DIALOG).toExist();
        yield* play.click(CANCEL);
        yield* play.expect(DIALOG).toBeAbsent();
      }),
    );
  });

  test("確認の dialog が出ている間に登録が始まると、応答を待つ間は dialog の「キャンセル」を押せない", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* played(listing(1, true));
        yield* play.click(DELETE_BUTTON);
        yield* play.expect(blocked(CANCEL)).toBeAbsent();
        play.root.send(PasskeySettingsMessage.ClickedRegister());
        yield* play.expect(DIALOG).toExist();
        yield* play.expect(blocked(CANCEL)).toExist();
        yield* advanceClock(SPA_RESPONSE_LIMIT);
        yield* play.expect(blocked(CANCEL)).toBeAbsent();
      }),
    );
  });
});
