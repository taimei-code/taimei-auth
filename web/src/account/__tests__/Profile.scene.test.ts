import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import type { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { Submission } from "../../shared/submission";
import { AccountDeletionNoDeps } from "../account-deletion";
import type { CompanyMemberships } from "../current-company";
import { LoadSession, ProfileMessage, ProfileNoDeps } from "../pages/Profile";
import { currentOf, NO_COMPANY } from "./company-memberships";
import { LAST_OWNER_TEXT, modelsAfterRefusal } from "./deleting-account";
import { openProfile, succeededLoad } from "./profile-play";

const loadedScene = (companyMemberships: CompanyMemberships = NO_COMPANY) =>
  Effect.map(HtmlScene.make(ProfileNoDeps, { companyMemberships }), (s) =>
    s.resolve(LoadSession, succeededLoad),
  );

type Present = Extract<Component.Model<typeof ProfileNoDeps>["profile"], { _tag: "Present" }>;

const presentWith = (fields: Partial<Omit<Present, "_tag">>) =>
  Effect.map(loadedScene(), (s) =>
    s.given(({ profile }) => ({
      profile: profile._tag === "Present" ? { ...profile, ...fields } : profile,
    })),
  );

const heading = HtmlLocator.role("heading", { name: "プロフィール" });

const button = (name: string) => HtmlLocator.role("button", { name });

const nameField = HtmlLocator.label("名前");

const image = HtmlLocator.role("img", { name: "山田" });

describe("プロフィールの画面", () => {
  test("見出し、メールアドレス (変えられない)、名前、保存、写真、退会のボタンを出す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const { play } = yield* openProfile();
        yield* play.expect(heading).toExist();
        yield* play.expect(HtmlLocator.label("メールアドレス")).toBeDisabled();
        yield* play.expect(nameField).toHaveValue("山田");
        yield* play.expect(button("保存")).toHaveAttributes(ENABLED);
        yield* play.expect(Locator.text("プロフィール写真")).toExist();
        yield* play.expect(button("退会する")).toExist();
      }),
    );
  });

  test("写真の大きさの上限は、数と単位の間で改行しない", async () => {
    await runScoped(
      Effect.map(loadedScene(), (s) => {
        expect(JSON.stringify(s.get(Locator.attr("id", "avatar-help")))).toContain(
          "PNG / JPEG / WebP, 5\u00a0MB\u00a0まで",
        );
      }),
    );
  });

  test("現在の事業所があれば、名前と role を出す", async () => {
    await runScoped(
      Effect.map(
        loadedScene(
          currentOf({
            companyId: "company-1",
            companyName: "株式会社サンプル",
            role: "OWNER",
            orgCode: "CORPORATE",
          }),
        ),
        (s) => {
          s.expect(Locator.text("現在の事業所"))
            .toExist()
            .expect(Locator.text("株式会社サンプル (オーナー)"))
            .toExist()
            .expect(Locator.text("法人"))
            .toExist();
        },
      ),
    );
    await runScoped(
      Effect.map(loadedScene(), (s) => {
        s.expect(Locator.text("現在の事業所")).toBeAbsent();
      }),
    );
  });

  test("写真が無ければ名前の頭文字を大文字で、名前も無ければ ? を出し、写真があれば名前を代替の文にして出す", async () => {
    for (const [loadedName, initial] of [
      ["taro", "T"],
      ["", "?"],
    ] as const) {
      await runScoped(
        Effect.map(presentWith({ loadedName }), (s) => {
          s.expect(Locator.text(initial)).toExist().expect(HtmlLocator.role("img")).toBeAbsent();
        }),
      );
    }
    await runScoped(
      Effect.map(presentWith({ maybeImageUrl: Option.some("https://blob.example/a.png") }), (s) => {
        s.expect(image).toHaveAttributes({
          src: "https://blob.example/a.png",
          referrerpolicy: "no-referrer",
        });
      }),
    );
  });

  test("空の名前を送った後は、名前の欄に必須の誤りを出す", async () => {
    await runScoped(
      Effect.map(presentWith({ nameDraft: "", showsRequiredErrors: true }), (s) => {
        s.expect(Locator.text("名前を入力してください。"))
          .toExist()
          .expect(nameField)
          .toHaveAttribute("aria-invalid", "true");
      }),
    );
  });

  test("保存中と写真の送信中は、欄とボタンを止めて文言を替え、写真の失敗は alert で出す", async () => {
    await runScoped(
      Effect.map(
        presentWith({ save: Submission.Submitting(), avatar: Submission.Submitting() }),
        (s) => {
          s.expect(nameField)
            .toBeDisabled()
            .expect(button("保存中…"))
            .toExist()
            .expect(HtmlLocator.label("アップロード中…"))
            .toBeDisabled();
        },
      ),
    );
    await runScoped(
      Effect.map(
        presentWith({ avatar: Submission.Rejected({ message: "送れませんでした" }) }),
        (s) => {
          s.expect(HtmlLocator.role("alert"))
            .toHaveText("送れませんでした")
            .expect(HtmlLocator.label("画像を変更"))
            .toHaveAttributes(ENABLED);
        },
      ),
    );
  });

  test("session の user が無い間は、見出しを出さない", async () => {
    await runScoped(
      Effect.map(HtmlScene.make(ProfileNoDeps, { companyMemberships: NO_COMPANY }), (s) => {
        s.expect(heading).toBeAbsent();
        s.resolve(LoadSession, succeededLoad).expect(heading).toExist();
      }),
    );
  });

  test("session の読み取りに失敗したら、見出しと、取得できなかった旨を出す", async () => {
    await runScoped(
      Effect.map(HtmlScene.make(ProfileNoDeps, { companyMemberships: NO_COMPANY }), (s) => {
        s.resolve(LoadSession, ProfileMessage.FailedLoadSession({ failure: "Unexpected" }))
          .expect(heading)
          .toExist()
          .expect(HtmlLocator.role("alert"))
          .toHaveText("プロフィールを取得できませんでした。");
      }),
    );
  });

  test("退会が拒まれた時は、その文言を alert で出す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const { closed } = yield* modelsAfterRefusal;
        const s = yield* HtmlScene.make(AccountDeletionNoDeps, {});
        s.given(closed).expect(HtmlLocator.role("alert")).toHaveText(LAST_OWNER_TEXT);
      }),
    );
  });
});
