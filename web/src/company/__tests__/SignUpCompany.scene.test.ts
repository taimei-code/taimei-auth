import { describe, test } from "bun:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { SIGN_OUT_FAILED } from "../../auth/sign-out";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { Submission } from "../../shared/submission";
import {
  CheckSession,
  CreateCompany,
  SignOutOfSignup,
  SignUpCompanyPageEvents,
  SignUpCompanyPageMessage,
  SignUpCompanyPageNoDeps,
} from "../pages/SignUpCompany";

const REDIRECT_URL = "https://app.taimei-code.com/dashboard";

const checking = () => HtmlScene.make(SignUpCompanyPageNoDeps, { redirectUrl: REDIRECT_URL });

const editing = () =>
  Effect.map(checking(), (s) =>
    s.given({
      phase: {
        _tag: "Editing",
        name: "",
        orgCode: "PERSONAL",
        creation: Submission.Idle(),
        signOut: Submission.Idle(),
        showsRequiredErrors: false,
      },
    }),
  );

const nameInput = HtmlLocator.label("事業所名");
const createButton = HtmlLocator.role("button", { name: "事業所を作成" });
const companyForm = HtmlLocator.role("form", { name: "事業所登録フォーム" });
const personalRadio = HtmlLocator.role("radio", { name: "個人事業主" });
const corporateRadio = HtmlLocator.role("radio", { name: "法人" });
const signOutButton = HtmlLocator.role("button", { name: "別のアカウントでログインする" });

describe("事業所の登録の画面", () => {
  test("確認の間は status だけを出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* checking();
        s.expect(HtmlLocator.role("status"))
          .toExist()
          .expect(Locator.text("読み込み中…"))
          .toExist()
          .expect(nameInput)
          .toBeAbsent()
          .expect(createButton)
          .toBeAbsent()
          .resolve(CheckSession, SignUpCompanyPageMessage.FailedCheckSession());
      }),
    );
  });

  test("form は見出し、説明、事業所名、事業形態、作成のボタン、URL の注意、別のアカウントの button を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* editing();
        s.expect(Locator.text("事業所を登録してください"))
          .toExist()
          .expect(Locator.text("taimei では事業所単位で課金 / メンバー管理を行います。"))
          .toExist()
          .expect(nameInput)
          .toHaveAttributes({
            placeholder: "例: 株式会社サンプル / 山田太郎",
            "aria-describedby": "company-name-hint",
          })
          .expect(Locator.text("法人なら正式社名、個人事業主なら屋号 (なければご自身のお名前)"))
          .toExist()
          .expect(HtmlLocator.role("group", { name: "事業形態" }))
          .toExist()
          .expect(personalRadio)
          .toBeChecked()
          .expect(corporateRadio)
          .toBeChecked(false)
          .expect(createButton)
          .toHaveAttributes(ENABLED)
          .expect(Locator.text("URL が auth.taimei-code.com であることを確認してください"))
          .toExist()
          .expect(signOutButton)
          .toHaveAttributes(ENABLED);
      }),
    );
  });

  test("事業所名を入れて送ると、選んだ事業形態で作成し、成功で戻り先を application に渡す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* editing();
        s.type(nameInput, "株式会社サンプル")
          .expect(createButton)
          .toHaveAttributes(ENABLED)
          .change(corporateRadio, "CORPORATE")
          .expect(corporateRadio)
          .toBeChecked()
          .submit(companyForm)
          .expect(nameInput)
          .toBeDisabled()
          .expect(personalRadio)
          .toBeDisabled()
          .expect(createButton)
          .toHaveAttribute("aria-disabled", "true")
          .expectExact(CreateCompany)
          .resolve(CreateCompany, SignUpCompanyPageMessage.SucceededCreateCompany())
          .emitted(
            SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
          );
      }),
    );
  });

  test("作成の失敗で固定の文言を alert で出し、入力を戻す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* editing();
        s.type(nameInput, "株式会社サンプル")
          .submit(companyForm)
          .resolve(
            CreateCompany,
            SignUpCompanyPageMessage.FailedCreateCompany({ failure: "Unexpected" }),
          )
          .expect(HtmlLocator.role("alert"))
          .toHaveText("事業所登録に失敗しました")
          .expect(nameInput)
          .toHaveAttributes(ENABLED)
          .expect(createButton)
          .toHaveAttributes(ENABLED);
      }),
    );
  });

  test("ログアウトに失敗すると失敗の文言を出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* editing();
        s.click(signOutButton)
          .resolve(SignOutOfSignup, SignUpCompanyPageMessage.FailedSignOut())
          .expect(HtmlLocator.role("alert"))
          .toHaveText(SIGN_OUT_FAILED);
      }),
    );
  });
});
