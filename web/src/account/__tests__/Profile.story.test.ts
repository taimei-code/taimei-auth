import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import { PageEvents } from "../page-contracts";
import {
  LoadSession,
  ProfileMessage,
  ProfileNoDeps,
  SaveProfile,
  UploadAvatar,
} from "../pages/Profile";
import {
  UPLOADED_IMAGE_URL,
  uploadTokenAnswer,
  whileAvatarUploadAnswers,
} from "./avatar-upload-answers";
import {
  BETTER_AUTH_FAILURE,
  signedInWith,
  whileBetterAuthAnswers,
  whileNetworkIsDown,
  whileProfileUpdateAnswers,
} from "./better-auth-answers";
import { NO_COMPANY } from "./company-memberships";
import { LAST_OWNER_TEXT } from "./deleting-account";
import { openProfile, succeededLoad, USER } from "./profile-play";

const notified = (tone: "Success" | "Error", text: string) => PageEvents.Notified({ tone, text });

const openedStory = Story.make(ProfileNoDeps, { companyMemberships: NO_COMPANY });

type ProfileStory = Effect.Success<typeof openedStory>;

const withLoaded = (body: (s: ProfileStory) => void) =>
  runScoped(Effect.map(openedStory, (s) => body(s.resolve(LoadSession, succeededLoad))));

const presentOf = ({ model: { profile } }: ProfileStory) =>
  profile._tag === "Present" ? profile : undefined;

const pngOf = (name: string) => new File(["x"], name, { type: "image/png" });

const heading = HtmlLocator.role("heading", { name: "プロフィール" });

const nameField = HtmlLocator.label("名前");

const button = (name: string) => HtmlLocator.role("button", { name });

const dialog = HtmlLocator.role("dialog");

describe("プロフィールを開く", () => {
  test("開くと session の user を読みに行き、user が無ければ何も出さない", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.expectExact(LoadSession);
        expect(s.model.profile._tag).toBe("Loading");
        s.resolve(LoadSession, ProfileMessage.SucceededLoadSession({ maybeUser: Option.none() }));
        expect(s.model.profile._tag).toBe("Absent");
      }),
    );
  });

  test("古い画面の session の結果は、今の画面を変えない", async () => {
    const loads = [
      Deferred.makeUnsafe<typeof ProfileMessage.Type>(),
      Deferred.makeUnsafe<typeof ProfileMessage.Type>(),
    ] as const;
    let started = 0;
    const loadSession = LoadSession.toLayer(() => {
      started += 1;
      return Deferred.await(loads[started === 1 ? 0 : 1]);
    });
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openProfile({ loadSession });
        reopen();
        yield* play.expect(heading).toBeAbsent();
        expect(started).toBe(2);
        yield* Deferred.succeed(loads[0], succeededLoad);
        yield* play.expect(heading).toBeAbsent();
        yield* Deferred.succeed(loads[1], succeededLoad);
        yield* play.expect(heading).toExist();
      }),
    );
  });

  test("session の読み取りに失敗したら、何も出さない", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.resolve(LoadSession, ProfileMessage.FailedLoadSession());
        expect(s.model.profile._tag).toBe("Absent");
      }),
    );
  });

  test("session の結果が二重に届いても、最初の結果を保つ", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.resolve(LoadSession, ProfileMessage.FailedLoadSession()).send(succeededLoad);
        expect(s.model.profile._tag).toBe("Absent");
      }),
    );
    await withLoaded((s) => {
      const loaded = s.model;
      s.send(ProfileMessage.FailedLoadSession());
      expect(s.model).toEqual(loaded);
    });
  });
});

describe("session の要求", () => {
  const load = () => runScoped(LoadSession.make().effect.pipe(Effect.provide(LoadSession.layer)));

  test("user の名前とメールアドレスと写真を渡し、null と空の写真は写真なしにする", async () => {
    for (const [image, maybeImageUrl] of [
      ["https://blob.example/a.png", Option.some("https://blob.example/a.png")],
      ["", Option.none()],
      [null, Option.none()],
    ] as const) {
      expect(await whileBetterAuthAnswers(signedInWith(image), load)).toEqual(
        ProfileMessage.SucceededLoadSession({ maybeUser: Option.some({ ...USER, maybeImageUrl }) }),
      );
    }
  });

  test("session が無い時と better-auth の失敗の応答は user なしに、通信の失敗は読み取りの失敗にする", async () => {
    const withoutUser = ProfileMessage.SucceededLoadSession({ maybeUser: Option.none() });
    expect(await whileBetterAuthAnswers({ status: 200, body: null }, load)).toEqual(withoutUser);
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(withoutUser);
    expect(await whileNetworkIsDown(load)).toEqual(ProfileMessage.FailedLoadSession());
  });
});

describe("名前の保存", () => {
  const failedSave = ProfileMessage.FailedSaveProfile({ message: "保存に失敗しました。" });

  test("保存すると名前を送り、成功で「保存しました。」を通知する", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.UpdatedName({ value: "山田太郎" }))
        .send(ProfileMessage.SubmittedProfileForm())
        .expectExact(SaveProfile.make({ name: "山田太郎" }))
        .resolve(SaveProfile, ProfileMessage.SucceededSaveProfile())
        .emitted(notified("Success", "保存しました。"));
      expect(presentOf(s)?.save._tag).toBe("Idle");
    });
  });

  test("保存に成功したら、写真の頭文字と代替の文に使う名前も新しい名前にする", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.UpdatedName({ value: "佐藤" }))
        .send(ProfileMessage.SubmittedProfileForm())
        .resolve(SaveProfile, ProfileMessage.SucceededSaveProfile())
        .emitted(notified("Success", "保存しました。"));
      expect(presentOf(s)?.loadedName).toBe("佐藤");
    });
  });

  test("better-auth が error を返したら、その文言を失敗として通知する", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm())
        .resolve(SaveProfile, failedSave)
        .emitted(notified("Error", "保存に失敗しました。"));
    });
  });

  test("保存中の二重の submit は捨てる", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm())
        .keepPending(SaveProfile)
        .send(ProfileMessage.SubmittedProfileForm())
        .expectExact(SaveProfile)
        .resolve(SaveProfile, failedSave)
        .emitted(notified("Error", "保存に失敗しました。"));
    });
  });

  test("古い画面の保存の結果は通知しない", async () => {
    const saved = Deferred.makeUnsafe<typeof ProfileMessage.Type>();
    await runOnTestHost(
      Effect.gen(function* () {
        const { play, reopen } = yield* openProfile({
          saveProfile: SaveProfile.toLayer(() => Deferred.await(saved)),
        });
        yield* play.click(button("保存"));
        yield* play.expect(button("保存中…")).toExist();
        reopen();
        yield* play.expect(button("保存")).toExist();
        yield* Deferred.succeed(saved, ProfileMessage.SucceededSaveProfile());
        yield* play.expect(button("保存")).toExist();
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("空白だけの名前は送らず、必須の誤りを出して名前の欄へ focus を移し、直して送ると誤りを消す", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.UpdatedName({ value: " " }))
        .send(ProfileMessage.SubmittedProfileForm())
        .expectExact(HtmlCommand.Focus)
        .resolve(HtmlCommand.Focus, { found: true });
      expect(presentOf(s)).toMatchObject({ showsRequiredErrors: true, save: { _tag: "Idle" } });
      s.send(ProfileMessage.UpdatedName({ value: "山田太郎" }));
      expect(presentOf(s)?.showsRequiredErrors).toBe(true);
      s.send(ProfileMessage.SubmittedProfileForm()).expectExact(
        SaveProfile.make({ name: "山田太郎" }),
      );
      expect(presentOf(s)?.showsRequiredErrors).toBe(false);
      s.resolve(SaveProfile, failedSave).emitted(notified("Error", "保存に失敗しました。"));
    });
    await runOnTestHost(
      Effect.gen(function* () {
        const { play } = yield* openProfile();
        yield* play.type(nameField, "");
        yield* play.click(button("保存"));
        yield* play.expect(nameField).toBeFocused();
      }),
    );
  });

  test("保存中に打った名前は受けない", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm()).keepPending(SaveProfile);
      const saving = s.model;
      s.send(ProfileMessage.UpdatedName({ value: "別の名前" }));
      expect(s.model).toEqual(saving);
      s.resolve(SaveProfile, failedSave).emitted(notified("Error", "保存に失敗しました。"));
    });
  });

  test("保存に失敗したら、写真の頭文字に使う名前は元のまま、打った名前を残して送り直せる", async () => {
    await withLoaded((s) => {
      const saveAndFail = () =>
        s
          .send(ProfileMessage.SubmittedProfileForm())
          .expectExact(SaveProfile.make({ name: "佐藤" }))
          .resolve(SaveProfile, failedSave)
          .emitted(notified("Error", "保存に失敗しました。"));
      s.send(ProfileMessage.UpdatedName({ value: "佐藤" }));
      saveAndFail();
      expect(presentOf(s)).toMatchObject({
        loadedName: "山田",
        nameDraft: "佐藤",
        save: { _tag: "Idle" },
      });
      saveAndFail();
    });
  });

  test("保存の結果が二重に届いても、通知は最初の 1 回だけ出す", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm())
        .resolve(SaveProfile, ProfileMessage.SucceededSaveProfile())
        .emitted(notified("Success", "保存しました。"));
      const saved = s.model;
      s.send(failedSave).send(ProfileMessage.SucceededSaveProfile());
      expect(s.model).toEqual(saved);
    });
  });
});

describe("名前の保存の要求", () => {
  const save = () =>
    runScoped(
      SaveProfile.make({ name: "山田太郎" }).effect.pipe(Effect.provide(SaveProfile.layer)),
    );

  test("名前を送り、成功の message にする", async () => {
    const { saved, sent } = await whileProfileUpdateAnswers(
      { status: 200, body: { status: true } },
      async (bodies) => ({ saved: await save(), sent: bodies }),
    );
    expect(saved).toEqual(ProfileMessage.SucceededSaveProfile());
    expect(sent).toEqual([JSON.stringify({ name: "山田太郎" })]);
  });

  test("better-auth の error の文言を失敗に載せ、文言が無い時と通信の失敗は既定の文言にする", async () => {
    const failedWith = (message: string) => ProfileMessage.FailedSaveProfile({ message });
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
  const failedUpload = (maybeImageUrl: Option.Option<string>) =>
    ProfileMessage.FailedUploadAvatar({ maybeImageUrl, message: "アップロードに失敗しました" });

  test("選んだ file を送り、失敗したら文言を残す", async () => {
    const file = pngOf("me.png");
    await withLoaded((s) => {
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [file, pngOf("second.png")] }))
        .expectExact(UploadAvatar.make({ file }))
        .resolve(UploadAvatar, failedUpload(Option.none()));
      expect(presentOf(s)?.avatar).toEqual({
        _tag: "Rejected",
        message: "アップロードに失敗しました",
      });
    });
  });

  test("送信中に二重に選んでも、送るのは 1 回だけ", async () => {
    await withLoaded((s) => {
      const file = pngOf("me.png");
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [file] }))
        .keepPending(UploadAvatar)
        .send(ProfileMessage.SelectedAvatarFiles({ files: [pngOf("again.png")] }))
        .expectExact(UploadAvatar.make({ file }))
        .resolve(UploadAvatar, failedUpload(Option.none()));
    });
  });

  test("file を選ばずに閉じたら、何も送らない", async () => {
    await withLoaded((s) => {
      const loaded = s.model;
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [] })).expectExact();
      expect(s.model).toEqual(loaded);
    });
  });

  test("送れたら新しい写真に替え、送った後の保存に失敗しても送れた写真を出し、送る前に失敗したら前の写真を残す", async () => {
    const imageUrl = "https://blob.example/b.png";
    const maybeImageUrl = Option.some(imageUrl);
    const select = ProfileMessage.SelectedAvatarFiles({ files: [pngOf("me.png")] });
    await withLoaded((s) => {
      s.send(select).resolve(UploadAvatar, ProfileMessage.SucceededUploadAvatar({ imageUrl }));
      expect(presentOf(s)).toMatchObject({ maybeImageUrl, avatar: { _tag: "Idle" } });
      s.send(select).resolve(UploadAvatar, failedUpload(Option.none()));
      expect(presentOf(s)?.maybeImageUrl).toEqual(maybeImageUrl);
    });
    await withLoaded((s) => {
      s.send(select).resolve(UploadAvatar, failedUpload(maybeImageUrl));
      expect(presentOf(s)?.maybeImageUrl).toEqual(maybeImageUrl);
    });
  });

  test("写真の結果が二重に届いても、最初の結果を保つ", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [pngOf("me.png")] })).resolve(
        UploadAvatar,
        ProfileMessage.SucceededUploadAvatar({ imageUrl: "a" }),
      );
      const sent = s.model;
      s.send(ProfileMessage.SucceededUploadAvatar({ imageUrl: "b" })).send(
        failedUpload(Option.none()),
      );
      expect(s.model).toEqual(sent);
    });
  });

  test("写真の送信の途中で画面を離れても、送り終えて user に保存する", async () => {
    const left = Promise.withResolvers<void>();
    const saved = Promise.withResolvers<void>();
    const sent = await whileAvatarUploadAnswers(
      {
        uploadToken: () => left.promise.then(uploadTokenAnswer),
        updateUser: async () => {
          saved.resolve();
          return Response.json({ status: true });
        },
      },
      (requests) =>
        runOnTestHost(
          Effect.gen(function* () {
            const { play, reopen } = yield* openProfile();
            yield* play.change(HtmlLocator.label("画像を変更"), { files: [pngOf("me.png")] });
            yield* play.expect(HtmlLocator.label("アップロード中…")).toExist();
            reopen();
            yield* play.expect(HtmlLocator.label("画像を変更")).toExist();
            left.resolve();
            yield* Effect.promise(() => saved.promise);
            return requests;
          }),
        ),
    );
    expect(sent.at(-1)).toBe(
      `/api/auth/update-user ${JSON.stringify({ image: UPLOADED_IMAGE_URL })}`,
    );
  });
});

describe("プロフィール写真の要求", () => {
  const upload = () =>
    runScoped(
      UploadAvatar.make({ file: pngOf("me.png") }).effect.pipe(Effect.provide(UploadAvatar.layer)),
    );

  test("契約の path で token を取り、写真を送り、その URL を user に保存する", async () => {
    const { uploaded, sent } = await whileAvatarUploadAnswers({}, async (requests) => ({
      uploaded: await upload(),
      sent: requests,
    }));
    expect(uploaded).toEqual(
      ProfileMessage.SucceededUploadAvatar({ imageUrl: UPLOADED_IMAGE_URL }),
    );
    expect(sent).toEqual([
      "POST /api/account/avatar/upload-token",
      "PUT /blob/",
      `/api/auth/update-user ${JSON.stringify({ image: UPLOADED_IMAGE_URL })}`,
    ]);
  });

  test("token を取れなければ写真を送らず、送った後の保存に失敗したら、送れた写真の URL と文言を失敗に載せる", async () => {
    const failedWith = (maybeImageUrl: Option.Option<string>, message: string) =>
      ProfileMessage.FailedUploadAvatar({ maybeImageUrl, message });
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
  const confirmDeletion = Effect.fnUntraced(function* (
    prepare: (wire: Effect.Success<ReturnType<typeof openProfile>>["wire"]) => void,
  ) {
    const opened = yield* openProfile();
    prepare(opened.wire);
    yield* opened.play.click(button("退会する"));
    yield* opened.play.click(button("退会を確定する"));
    return opened.play;
  });

  test("確定すると削除を送り、成功しても画面は送信中のまま (document の置き換えは application が行う)", async () => {
    await whileBetterAuthAnswers({ status: 200, body: { success: true } }, () =>
      runOnTestHost(
        Effect.gen(function* () {
          const play = yield* confirmDeletion((wire) => wire.answerWith(200, { ok: true }));
          yield* play.expect(dialog).toExist();
          yield* play.expect(button("キャンセル")).toHaveAttribute("aria-disabled", "true");
          expect(play.root.emitted).toEqual([]);
        }),
      ),
    );
  });

  test("唯一の OWNER の事業所があると中断し、dialog を閉じて文言を退会の欄に渡す", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* confirmDeletion((wire) => wire.answerWith(409, { _tag: "LastOwner" }));
        yield* play.expect(dialog).toBeAbsent();
        yield* play.expect(button("退会する")).toExist();
        expect(JSON.stringify(play.root.log())).toContain(LAST_OWNER_TEXT);
        expect(play.root.emitted).toEqual([]);
      }),
    );
  });

  test("削除中の二重の確定は捨てる", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* confirmDeletion((wire) => wire.neverAnswer());
        yield* play.click(button("退会を確定する"));
        yield* play.expectIgnored();
        yield* advanceClock(SPA_RESPONSE_LIMIT);
        yield* play.expect(dialog).toBeAbsent();
      }),
    );
  });

  test("削除が Unauthorized ならログインを求める", async () => {
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* confirmDeletion((wire) =>
          wire.answerWith(401, { _tag: "Unauthorized" }),
        );
        yield* play.expect(dialog).toExist();
        expect(play.root.emitted).toEqual([PageEvents.RequiredSignIn()]);
      }),
    );
  });
});
