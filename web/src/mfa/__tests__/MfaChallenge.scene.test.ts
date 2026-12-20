import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { routeHref } from "../../shared/route-href";
import {
  LoadChallengeState,
  MfaChallengePageMessage,
  MfaChallengePageNoDeps,
  VerifyCode,
} from "../pages/MfaChallenge";

const SIGN_IN_HREF = routeHref({
  href: () => "/auth?service_name=accounts&redirect_url=https%3A%2F%2Fauth.example.com%2Faccount",
});

const FOUND = { found: true };

const opened = () => HtmlScene.make(MfaChallengePageNoDeps, { signInHref: SIGN_IN_HREF });

const codeInput = HtmlLocator.label("確認コード");

const continueButton = HtmlLocator.role("button", { name: "ログインを続ける" });

describe("MFA チャレンジの画面", () => {
  test("読み込みの間は status だけを出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.expect(HtmlLocator.role("status"))
          .toExist()
          .expect(codeInput)
          .toBeAbsent()
          .expect(continueButton)
          .toBeAbsent()
          .resolve(
            LoadChallengeState,
            MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
          );
      }),
    );
  });

  test("期限切れでは案内とログイン画面への link を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: false }),
        )
          .expect(
            Locator.text(
              "セッションの有効期限が切れました。お手数ですが、もう一度ログインしてください。",
            ),
          )
          .toExist()
          .expect(HtmlLocator.role("link", { name: "ログイン画面へ" }))
          .toHaveAttributes({ href: SIGN_IN_HREF })
          .expect(codeInput)
          .toBeAbsent();
      }),
    );
  });

  test("入力欄は数字キーボードと OTP の自動入力の属性を持ち、hint を説明に結ぶ", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
        )
          .expect(codeInput)
          .toHaveAttributes({
            autocomplete: "one-time-code",
            inputmode: "numeric",
            "aria-invalid": "false",
            "aria-describedby": "mfa-challenge-code-hint",
          })
          .expect(continueButton)
          .toHaveAttributes({ "aria-disabled": false })
          .expect(HtmlLocator.role("link", { name: "ログインをやり直す" }))
          .toHaveAttributes({ href: SIGN_IN_HREF });
      }),
    );
  });

  test("送信中は入力と切り替えを止め、server の誤りは入力欄の説明に結んで欄へ focus する", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
        )
          .type(codeInput, "123456")
          .submit(HtmlLocator.role("form"))
          .expect(codeInput)
          .toBeDisabled()
          .expect(continueButton)
          .toHaveAttributes({ "aria-disabled": "true" })
          .expect(HtmlLocator.role("button", { name: "リカバリーコードを使う" }))
          .toHaveAttributes({ "aria-disabled": "true" })
          .resolve(VerifyCode, MfaChallengePageMessage.FailedVerifyCode({ failure: "InvalidCode" }))
          .expectExact(HtmlCommand.Focus)
          .resolve(HtmlCommand.Focus, FOUND)
          .expect(Locator.text("入力されたコードが正しくありません。"))
          .toExist()
          .expect(codeInput)
          .toHaveAttributes({
            "aria-invalid": "true",
            "aria-describedby": "mfa-challenge-code-hint mfa-challenge-code-error",
          });
      }),
    );
  });

  test("リカバリーコードに切り替えると、文字のキーボードにして誤りを消す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
        )
          .type(codeInput, "   ")
          .submit(HtmlLocator.role("form"))
          .resolve(HtmlCommand.Focus, FOUND)
          .expect(Locator.text("確認コードを入力してください。"))
          .toExist()
          .click(HtmlLocator.role("button", { name: "リカバリーコードを使う" }))
          .expect(HtmlLocator.label("リカバリーコード"))
          .toHaveAttributes({ inputmode: "text" })
          .expect(HtmlLocator.label("リカバリーコード"))
          .toHaveValue("")
          .expect(Locator.text("確認コードを入力してください。"))
          .toBeAbsent();
      }),
    );
  });
});
