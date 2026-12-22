import { describe, test } from "bun:test";
import { Option } from "effect";
import { expect, given, label, role, scene, text, withViewInputs } from "foldkit/scene";

import { Submission } from "../../../shared/foldkit/submission";
import * as CurrentCompany from "../../foldkit/current-company";
import { init, type Model, update, view } from "../../pages/foldkit/Profile";
import { currentOf, NO_COMPANY } from "./company-memberships";

const NO_CURRENT_COMPANY = CurrentCompany.init(NO_COMPANY);

const profileView = withViewInputs(view, { currentCompany: NO_CURRENT_COMPANY });

const present = (overrides: Partial<Model> = {}): Model => ({
  ...init(1).model,
  profile: {
    _tag: "Present",
    loadedName: "山田",
    nameDraft: "山田",
    email: "yamada@example.com",
    maybeImageUrl: Option.none(),
    save: Submission.Idle(),
    avatar: Submission.Idle(),
    showsRequiredErrors: false,
  },
  ...overrides,
});

const presentWith = (fields: Partial<Extract<Model["profile"], { _tag: "Present" }>>): Model => {
  const base = present();
  return base.profile._tag === "Present"
    ? { ...base, profile: { ...base.profile, ...fields } }
    : base;
};

describe("プロフィールの画面", () => {
  test("見出し、メールアドレス (変えられない)、名前、保存、写真、退会のボタンを出す", () => {
    scene(
      { update, view: profileView() },
      given(present()),
      expect(role("heading", { name: "プロフィール" })).toExist(),
      expect(label("メールアドレス")).toBeDisabled(),
      expect(label("名前")).toHaveValue("山田"),
      expect(role("button", { name: "保存" })).toBeEnabled(),
      expect(text("プロフィール写真")).toExist(),
      expect(role("button", { name: "退会する" })).toExist(),
    );
  });

  test("写真の大きさの上限は、数と単位の間で改行しない", () => {
    scene(
      { update, view: profileView() },
      given(present()),
      expect(text("PNG / JPEG / WebP, 5\u00a0MB\u00a0まで")).toExist(),
    );
  });

  test("現在の事業所があれば、名前と role を出す", () => {
    scene(
      {
        update,
        view: profileView({
          currentCompany: CurrentCompany.init(
            currentOf({
              companyId: "company-1",
              companyName: "株式会社サンプル",
              role: "OWNER",
              orgCode: "CORPORATE",
            }),
          ),
        }),
      },
      given(present()),
      expect(text("現在の事業所")).toExist(),
      expect(text("株式会社サンプル (オーナー)")).toExist(),
      expect(text("法人")).toExist(),
    );
  });

  test("写真が無ければ名前の頭文字を大文字で、名前も無ければ ? を出し、写真があれば名前を代替の文にして出す", () => {
    for (const [loadedName, initial] of [
      ["taro", "T"],
      ["", "?"],
    ] as const) {
      scene(
        { update, view: profileView() },
        given(presentWith({ loadedName })),
        expect(text(initial)).toExist(),
        expect(role("img")).toBeAbsent(),
      );
    }
    scene(
      { update, view: profileView() },
      given(presentWith({ maybeImageUrl: Option.some("https://blob.example/a.png") })),
      expect(role("img", { name: "山田" })).toHaveAttr("src", "https://blob.example/a.png"),
      expect(role("img", { name: "山田" })).toHaveAttr("referrerpolicy", "no-referrer"),
    );
  });

  test("空の名前を送った後は、名前の欄に必須の誤りを出す", () => {
    scene(
      { update, view: profileView() },
      given(presentWith({ nameDraft: "", showsRequiredErrors: true })),
      expect(text("名前を入力してください。")).toExist(),
      expect(label("名前")).toHaveAttr("aria-invalid", "true"),
    );
  });

  test("保存中と写真の送信中は、欄とボタンを止めて文言を替え、写真の失敗は alert で出す", () => {
    scene(
      { update, view: profileView() },
      given(presentWith({ save: Submission.Submitting(), avatar: Submission.Submitting() })),
      expect(label("名前")).toBeDisabled(),
      expect(role("button", { name: "保存中…" })).toExist(),
      expect(label("アップロード中…")).toBeDisabled(),
    );
    scene(
      { update, view: profileView() },
      given(presentWith({ avatar: Submission.Rejected({ message: "送れませんでした" }) })),
      expect(role("alert")).toHaveText("送れませんでした"),
      expect(label("画像を変更")).toBeEnabled(),
    );
  });

  test("session の user が無い間は、見出しを出さない", () => {
    scene(
      { update, view: profileView() },
      given(init(1).model),
      expect(role("heading", { name: "プロフィール" })).toBeAbsent(),
    );
  });

  test("退会が拒まれた時は、その文言を alert で出す", () => {
    const base = present();
    scene(
      { update, view: profileView() },
      given({
        ...base,
        deletion: {
          ...base.deletion,
          maybeFailureText: Option.some(
            "所有者として残っている事業所があります。先に委譲または削除してください。",
          ),
        },
      }),
      expect(role("alert")).toHaveText(
        "所有者として残っている事業所があります。先に委譲または削除してください。",
      ),
    );
  });
});
