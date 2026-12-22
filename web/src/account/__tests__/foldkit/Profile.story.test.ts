import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import {
  Command,
  expectNoOutMessage,
  expectOutMessage,
  given,
  message,
  model,
  story,
} from "foldkit/story";

import {
  DIALOG_RESOURCES_RELEASED,
  FIRST_DIALOG_CLOSING,
  FIRST_DIALOG_OPENING,
} from "../../../shared/__tests__/foldkit/dialog-resolvers";
import { runScoped } from "../../../shared/__tests__/effect-ui-runners";
import { DeleteAccount } from "../../foldkit/account-deletion";
import * as AccountDeletion from "../../foldkit/account-deletion";
import {
  init,
  LoadSession,
  Message,
  type Model,
  OutMessage,
  SaveProfile,
  update,
  UploadAvatar,
} from "../../pages/foldkit/Profile";
import { UPLOADED_IMAGE_URL, whileAvatarUploadAnswers } from "../avatar-upload-answers";
import {
  BETTER_AUTH_FAILURE,
  signedInWith,
  whileBetterAuthAnswers,
  whileNetworkIsDown,
  whileProfileUpdateAnswers,
} from "../better-auth-answers";

const VISIT = 3;

const opened = () => init(VISIT);

const USER = { name: "山田", email: "yamada@example.com", maybeImageUrl: Option.none() };

const loaded = (): Model =>
  update(
    opened().model,
    Message.SucceededLoadSession({ visit: VISIT, maybeUser: Option.some(USER) }),
  ).model;

const presentOf = (current: Model) =>
  current.profile._tag === "Present" ? current.profile : undefined;

const deletionMessage = (message: AccountDeletion.Message) =>
  Message.GotAccountDeletionMessage({ message });

describe("プロフィールを開く", () => {
  test("開くと session の user を読みに行き、user が無ければ何も出さない", () => {
    expect(opened().commands).toMatchObject([{ name: LoadSession.name, args: { visit: VISIT } }]);
    story(
      update,
      given(opened().model),
      message(Message.SucceededLoadSession({ visit: VISIT, maybeUser: Option.none() })),
      model((next) => {
        expect(next.profile._tag).toBe("Absent");
      }),
    );
  });

  test("古い画面の session の結果は、今の画面を変えない", () => {
    story(
      update,
      given(opened().model),
      message(Message.SucceededLoadSession({ visit: VISIT - 1, maybeUser: Option.some(USER) })),
      model((next) => {
        expect(next.profile._tag).toBe("Loading");
      }),
    );
  });

  test("session の読み取りに失敗したら、何も出さない", () => {
    expect(
      update(opened().model, Message.FailedLoadSession({ visit: VISIT })).model.profile._tag,
    ).toBe("Absent");
  });

  test("session の結果が二重に届いても、最初の結果を保つ", () => {
    const absent = update(opened().model, Message.FailedLoadSession({ visit: VISIT })).model;
    const again = Message.SucceededLoadSession({ visit: VISIT, maybeUser: Option.some(USER) });
    expect(update(absent, again).model).toEqual(absent);
    expect(update(loaded(), Message.FailedLoadSession({ visit: VISIT })).model).toEqual(loaded());
  });
});

describe("session の要求", () => {
  const load = () => runScoped(LoadSession({ visit: VISIT }).effect);

  test("user の名前とメールアドレスと写真を渡し、null と空の写真は写真なしにする", async () => {
    for (const [image, maybeImageUrl] of [
      ["https://blob.example/a.png", Option.some("https://blob.example/a.png")],
      ["", Option.none()],
      [null, Option.none()],
    ] as const) {
      expect(await whileBetterAuthAnswers(signedInWith(image), load)).toEqual(
        Message.SucceededLoadSession({
          visit: VISIT,
          maybeUser: Option.some({ ...USER, maybeImageUrl }),
        }),
      );
    }
  });

  test("session が無い時と better-auth の失敗の応答は user なしに、通信の失敗は読み取りの失敗にする", async () => {
    const withoutUser = Message.SucceededLoadSession({ visit: VISIT, maybeUser: Option.none() });
    expect(await whileBetterAuthAnswers({ status: 200, body: null }, load)).toEqual(withoutUser);
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(withoutUser);
    expect(await whileNetworkIsDown(load)).toEqual(Message.FailedLoadSession({ visit: VISIT }));
  });
});

describe("名前の保存", () => {
  test("保存すると名前を送り、成功で「保存しました。」を通知する", () => {
    story(
      update,
      given(loaded()),
      message(Message.UpdatedName({ value: "山田太郎" })),
      message(Message.SubmittedProfileForm()),
      Command.expectHas(SaveProfile),
      Command.resolve(SaveProfile, Message.SucceededSaveProfile({ visit: VISIT })),
      expectOutMessage(OutMessage.Notified({ tone: "Success", text: "保存しました。" })),
    );
  });

  test("保存に成功したら、写真の頭文字と代替の文に使う名前も新しい名前にする", () => {
    story(
      update,
      given(loaded()),
      message(Message.UpdatedName({ value: "佐藤" })),
      message(Message.SubmittedProfileForm()),
      Command.resolve(SaveProfile, Message.SucceededSaveProfile({ visit: VISIT })),
      model((next) => {
        expect(presentOf(next)?.loadedName).toBe("佐藤");
      }),
      expectOutMessage(OutMessage.Notified({ tone: "Success", text: "保存しました。" })),
    );
  });

  test("better-auth が error を返したら、その文言を失敗として通知する", () => {
    story(
      update,
      given(loaded()),
      message(Message.SubmittedProfileForm()),
      Command.resolve(
        SaveProfile,
        Message.FailedSaveProfile({ visit: VISIT, message: "保存に失敗しました。" }),
      ),
      expectOutMessage(OutMessage.Notified({ tone: "Error", text: "保存に失敗しました。" })),
    );
  });

  test("保存中の二重の submit は捨てる", () => {
    const first = update(loaded(), Message.SubmittedProfileForm());
    const second = update(first.model, Message.SubmittedProfileForm());
    expect(first.commands).toMatchObject([{ name: SaveProfile.name }]);
    expect(second.commands).toBeUndefined();
  });

  test("古い画面の保存の結果は通知しない", () => {
    story(
      update,
      given(update(loaded(), Message.SubmittedProfileForm()).model),
      message(Message.SucceededSaveProfile({ visit: VISIT - 1 })),
      expectNoOutMessage(),
    );
  });

  test("空白だけの名前は送らず、必須の誤りを出して名前の欄へ focus を移し、直して送ると誤りを消す", () => {
    const blank = update(loaded(), Message.UpdatedName({ value: " " })).model;
    const refused = update(blank, Message.SubmittedProfileForm());
    expect(refused.commands).toMatchObject([{ name: "FocusProfileName" }]);
    expect(presentOf(refused.model)).toMatchObject({
      showsRequiredErrors: true,
      save: { _tag: "Idle" },
    });
    const fixed = update(refused.model, Message.UpdatedName({ value: "山田太郎" })).model;
    expect(presentOf(fixed)?.showsRequiredErrors).toBe(true);
    const sent = update(fixed, Message.SubmittedProfileForm());
    expect(sent.commands).toMatchObject([{ name: SaveProfile.name, args: { name: "山田太郎" } }]);
    expect(presentOf(sent.model)?.showsRequiredErrors).toBe(false);
  });

  test("保存中に打った名前は受けない", () => {
    const saving = update(loaded(), Message.SubmittedProfileForm()).model;
    expect(update(saving, Message.UpdatedName({ value: "別の名前" })).model).toEqual(saving);
  });

  test("保存に失敗したら、写真の頭文字に使う名前は元のまま、打った名前を残して送り直せる", () => {
    const saving = update(
      update(loaded(), Message.UpdatedName({ value: "佐藤" })).model,
      Message.SubmittedProfileForm(),
    ).model;
    const failed = update(saving, Message.FailedSaveProfile({ visit: VISIT, message: "失敗" }));
    expect(presentOf(failed.model)).toMatchObject({
      loadedName: "山田",
      nameDraft: "佐藤",
      save: { _tag: "Idle" },
    });
    expect(update(failed.model, Message.SubmittedProfileForm()).commands).toMatchObject([
      { name: SaveProfile.name },
    ]);
  });

  test("保存の結果が二重に届いても、通知は最初の 1 回だけ出す", () => {
    const saving = update(loaded(), Message.SubmittedProfileForm()).model;
    const saved = update(saving, Message.SucceededSaveProfile({ visit: VISIT }));
    const again = update(saved.model, Message.FailedSaveProfile({ visit: VISIT, message: "失敗" }));
    expect(saved.outMessage).toEqual(
      OutMessage.Notified({ tone: "Success", text: "保存しました。" }),
    );
    expect(again).toEqual({ model: saved.model });
  });
});

describe("名前の保存の要求", () => {
  const save = () => runScoped(SaveProfile({ visit: VISIT, name: "山田太郎" }).effect);

  test("名前を送り、成功の message にする", async () => {
    const { saved, sent } = await whileProfileUpdateAnswers(
      { status: 200, body: { status: true } },
      async (bodies) => ({ saved: await save(), sent: bodies }),
    );
    expect(saved).toEqual(Message.SucceededSaveProfile({ visit: VISIT }));
    expect(sent).toEqual([JSON.stringify({ name: "山田太郎" })]);
  });

  test("better-auth の error の文言を失敗に載せ、文言が無い時と通信の失敗は既定の文言にする", async () => {
    const failedWith = (text: string) => Message.FailedSaveProfile({ visit: VISIT, message: text });
    expect(
      await whileBetterAuthAnswers({ status: 400, body: { message: "長すぎます" } }, save),
    ).toEqual(failedWith("長すぎます"));
    expect(await whileBetterAuthAnswers({ status: 500, body: {} }, save)).toEqual(
      failedWith("保存に失敗しました。"),
    );
    expect(await whileNetworkIsDown(save)).toEqual(failedWith("保存に失敗しました。"));
  });
});

describe("プロフィール写真", () => {
  test("選んだ file を送り、失敗したら文言を残す", () => {
    const file = new File(["x"], "me.png", { type: "image/png" });
    story(
      update,
      given(loaded()),
      message(Message.SelectedAvatarFiles({ files: [file] })),
      Command.resolve(
        UploadAvatar,
        Message.FailedUploadAvatar({
          visit: VISIT,
          maybeImageUrl: Option.none(),
          message: "アップロードに失敗しました",
        }),
      ),
      model((next) => {
        expect(presentOf(next)?.avatar).toEqual({
          _tag: "Rejected",
          message: "アップロードに失敗しました",
        });
      }),
    );
  });

  test("送信中に二重に選んでも、送るのは 1 回だけ", () => {
    const file = new File(["x"], "me.png", { type: "image/png" });
    const first = update(loaded(), Message.SelectedAvatarFiles({ files: [file] }));
    const second = update(first.model, Message.SelectedAvatarFiles({ files: [file] }));
    expect(first.commands).toMatchObject([{ name: UploadAvatar.name }]);
    expect(second.commands).toBeUndefined();
  });

  test("file を選ばずに閉じたら、何も送らない", () => {
    expect(update(loaded(), Message.SelectedAvatarFiles({ files: [] }))).toEqual({
      model: loaded(),
    });
  });

  test("送れたら新しい写真に替え、送った後の保存に失敗しても送れた写真を出し、送る前に失敗したら前の写真を残す", () => {
    const uploading = update(
      loaded(),
      Message.SelectedAvatarFiles({ files: [new File(["x"], "me.png")] }),
    ).model;
    const maybeImageUrl = Option.some("https://blob.example/b.png");
    const sent = update(
      uploading,
      Message.SucceededUploadAvatar({ visit: VISIT, imageUrl: "https://blob.example/b.png" }),
    ).model;
    expect(presentOf(sent)).toMatchObject({ maybeImageUrl, avatar: { _tag: "Idle" } });
    const again = update(sent, Message.SelectedAvatarFiles({ files: [new File(["x"], "c.png")] }));
    const failed = Message.FailedUploadAvatar({
      visit: VISIT,
      maybeImageUrl: Option.none(),
      message: "失敗",
    });
    expect(presentOf(update(again.model, failed).model)?.maybeImageUrl).toEqual(maybeImageUrl);
    expect(presentOf(update(uploading, { ...failed, maybeImageUrl }).model)?.maybeImageUrl).toEqual(
      maybeImageUrl,
    );
  });

  test("写真の結果が二重に届いても、最初の結果を保つ", () => {
    const succeeded = Message.SucceededUploadAvatar({ visit: VISIT, imageUrl: "a" });
    const sent = update(
      update(loaded(), Message.SelectedAvatarFiles({ files: [new File(["x"], "me.png")] })).model,
      succeeded,
    ).model;
    expect(update(sent, { ...succeeded, imageUrl: "b" }).model).toEqual(sent);
  });
});

describe("プロフィール写真の要求", () => {
  const file = new File(["x"], "me.png", { type: "image/png" });
  const upload = () => runScoped(UploadAvatar({ visit: VISIT, file }).effect);

  test("契約の path で token を取り、写真を送り、その URL を user に保存する", async () => {
    const { uploaded, sent } = await whileAvatarUploadAnswers({}, async (requests) => ({
      uploaded: await upload(),
      sent: requests,
    }));
    expect(uploaded).toEqual(
      Message.SucceededUploadAvatar({ visit: VISIT, imageUrl: UPLOADED_IMAGE_URL }),
    );
    expect(sent).toEqual([
      "POST /api/account/avatar/upload-token",
      "PUT /blob/",
      `/api/auth/update-user ${JSON.stringify({ image: UPLOADED_IMAGE_URL })}`,
    ]);
  });

  test("token を取れなければ写真を送らず、送った後の保存に失敗したら、送れた写真の URL と文言を失敗に載せる", async () => {
    const failedWith = (maybeImageUrl: Option.Option<string>, text: string) =>
      Message.FailedUploadAvatar({ visit: VISIT, maybeImageUrl, message: text });
    expect(
      await whileAvatarUploadAnswers(
        { uploadToken: async () => new Response(null, { status: 400 }) },
        async (requests) => ({ uploaded: await upload(), sent: requests }),
      ),
    ).toEqual({
      uploaded: failedWith(Option.none(), "Vercel Blob: Failed to  retrieve the client token"),
      sent: ["POST /api/account/avatar/upload-token"],
    });
    const refusingWith = (body: object) => ({
      updateUser: async () => Response.json(body, { status: 400 }),
    });
    expect(await whileAvatarUploadAnswers(refusingWith({ message: "だめ" }), upload)).toEqual(
      failedWith(Option.some(UPLOADED_IMAGE_URL), "だめ"),
    );
    expect(await whileAvatarUploadAnswers(refusingWith({}), upload)).toEqual(
      failedWith(Option.some(UPLOADED_IMAGE_URL), "画像の保存に失敗しました"),
    );
    expect(
      await whileAvatarUploadAnswers(
        { updateUser: () => Promise.reject(new TypeError("network down")) },
        upload,
      ),
    ).toMatchObject({ maybeImageUrl: Option.some(UPLOADED_IMAGE_URL) });
    expect(
      await whileAvatarUploadAnswers({ updateUser: () => Promise.reject("network down") }, upload),
    ).toEqual(failedWith(Option.some(UPLOADED_IMAGE_URL), "アップロードに失敗しました"));
  });
});

describe("退会", () => {
  const asked = (): Model =>
    update(loaded(), deletionMessage(AccountDeletion.Message.ClickedDeleteAccount())).model;

  const confirming = (): Model =>
    update(asked(), deletionMessage(AccountDeletion.Message.ClickedConfirmDeletion())).model;

  test("確定すると削除を送り、成功しても画面は送信中のまま (document の置き換えは application が行う)", () => {
    story(
      update,
      given(loaded()),
      message(deletionMessage(AccountDeletion.Message.ClickedDeleteAccount())),
      ...FIRST_DIALOG_OPENING,
      message(deletionMessage(AccountDeletion.Message.ClickedConfirmDeletion())),
      Command.resolve(
        DeleteAccount,
        AccountDeletion.Message.SucceededDeleteAccount({ visit: VISIT }),
      ),
      model((next) => {
        expect(AccountDeletion.isSubmitting(next.deletion)).toBe(true);
      }),
      expectNoOutMessage(),
    );
  });

  test("唯一の OWNER の事業所があると中断し、文言を出す", () => {
    story(
      update,
      given(confirming()),
      message(
        deletionMessage(
          AccountDeletion.Message.FailedDeleteAccount({ visit: VISIT, failure: "LastOwner" }),
        ),
      ),
      ...FIRST_DIALOG_CLOSING,
      DIALOG_RESOURCES_RELEASED,
      model((next) => {
        expect(next.deletion.maybeFailureText).toEqual(
          Option.some("所有者として残っている事業所があります。先に委譲または削除してください。"),
        );
      }),
      expectNoOutMessage(),
    );
  });

  test("削除中の二重の確定は捨てる", () => {
    const second = update(
      confirming(),
      deletionMessage(AccountDeletion.Message.ClickedConfirmDeletion()),
    );
    expect(second.commands ?? []).toEqual([]);
  });

  test("削除が Unauthorized ならログインを求める", () => {
    story(
      update,
      given(confirming()),
      message(
        deletionMessage(
          AccountDeletion.Message.FailedDeleteAccount({ visit: VISIT, failure: "Unauthorized" }),
        ),
      ),
      expectOutMessage(OutMessage.RequiredSignIn()),
    );
  });
});
