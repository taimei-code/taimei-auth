import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Fiber, Layer, Option } from "effect";
import { HtmlCommand } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import {
  AvatarUploadOutcome,
  AwaitAvatarUpload,
  LatestAvatarUpload,
  UploadAvatar,
} from "../avatar-upload";
import { PageEvents } from "../page-contracts";
import { LoadSession, ProfileMessage, ProfileNoDeps, SaveProfile } from "../pages/Profile";
import {
  pngOf,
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

const SESSION_MISSING = ProfileMessage.FailedLoadSession({ failure: "Unauthorized" });
const LOAD_FAILED = ProfileMessage.FailedLoadSession({ failure: "Unexpected" });

const openedStory = Story.make(ProfileNoDeps, { companyMemberships: NO_COMPANY });

type ProfileStory = Effect.Success<typeof openedStory>;

const withLoaded = (body: (s: ProfileStory) => void) =>
  runScoped(Effect.map(openedStory, (s) => body(s.resolve(LoadSession, succeededLoad))));

const presentOf = ({ model: { profile } }: ProfileStory) =>
  profile._tag === "Present" ? profile : undefined;

const heading = HtmlLocator.role("heading", { name: "プロフィール" });

const nameField = HtmlLocator.label("名前");

const button = (name: string) => HtmlLocator.role("button", { name });

const dialog = HtmlLocator.role("dialog");

describe("プロフィールを開く", () => {
  test("開くと session の user を読みに行き、session が無ければログイン画面への移動を頼む", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.expectExact(LoadSession);
        expect(s.model.profile._tag).toBe("Loading");
        s.resolve(LoadSession, SESSION_MISSING).emitted(PageEvents.RequiredSignIn());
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

  test("session の読み取りに失敗したら、取得できなかったことにする", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.resolve(LoadSession, LOAD_FAILED);
        expect(s.model.profile._tag).toBe("Unavailable");
      }),
    );
  });

  test("session の結果が二重に届いても、最初の結果を保つ", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.resolve(LoadSession, LOAD_FAILED).send(succeededLoad);
        expect(s.model.profile._tag).toBe("Unavailable");
      }),
    );
    await withLoaded((s) => {
      const loaded = s.model;
      s.send(LOAD_FAILED);
      expect(s.model).toEqual(loaded);
    });
  });
});

describe("session の要求", () => {
  const load = () =>
    runScoped(
      LoadSession.make().effect.pipe(
        Effect.provide(LoadSession.layer.pipe(Layer.provide(LatestAvatarUpload.layer))),
      ),
    );

  test("user の名前とメールアドレスと写真を渡し、null と空の写真は写真なしにする", async () => {
    for (const [image, maybeImageUrl] of [
      ["https://blob.example/a.png", Option.some("https://blob.example/a.png")],
      ["", Option.none()],
      [null, Option.none()],
    ] as const) {
      expect(await whileBetterAuthAnswers(signedInWith(image), load)).toEqual(
        ProfileMessage.SucceededLoadSession({
          user: { ...USER, maybeImageUrl },
          isUploadingAvatar: false,
        }),
      );
    }
  });

  test("session が無い時はログインを求める失敗に、better-auth の失敗の応答と通信の失敗は読み取りの失敗にする", async () => {
    expect(await whileBetterAuthAnswers({ status: 200, body: null }, load)).toEqual(
      SESSION_MISSING,
    );
    expect(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, load)).toEqual(LOAD_FAILED);
    expect(await whileNetworkIsDown(load)).toEqual(LOAD_FAILED);
  });
});

describe("名前の保存", () => {
  const failedSave = ProfileMessage.FailedSaveProfile({ failure: "UserNotUpdated" });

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

  test("保存に失敗したら、決まった文言を通知する", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm())
        .resolve(SaveProfile, failedSave)
        .emitted(notified("Error", "保存に失敗しました。"));
    });
  });

  test("保存が Unauthorized を受けたら、文言を出さずログイン画面への移動を頼む", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SubmittedProfileForm())
        .resolve(SaveProfile, ProfileMessage.FailedSaveProfile({ failure: "Unauthorized" }))
        .emitted(PageEvents.RequiredSignIn());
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

  test("401 はログインを求める失敗に、ほかの失敗の応答と通信の失敗は、better-auth の文言を載せずに保存の失敗にする", async () => {
    const failedWith = (failure: "Unauthorized" | "UserNotUpdated") =>
      ProfileMessage.FailedSaveProfile({ failure });
    expect(
      await whileBetterAuthAnswers({ status: 401, body: { message: "Unauthorized" } }, save),
    ).toEqual(failedWith("Unauthorized"));
    expect(
      await whileBetterAuthAnswers({ status: 400, body: { message: "長すぎます" } }, save),
    ).toEqual(failedWith("UserNotUpdated"));
    expect(await whileNetworkIsDown(save)).toEqual(failedWith("UserNotUpdated"));
  });
});

describe("プロフィール写真", () => {
  const NOT_SENT = AvatarUploadOutcome.NotSent({ failure: "Unexpected" });
  const savedAs = (imageUrl: string) => AvatarUploadOutcome.Saved({ imageUrl });

  test("選んだ file を送り、失敗したら文言を残す", async () => {
    const file = pngOf("me.png");
    await withLoaded((s) => {
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [file, pngOf("second.png")] }))
        .expectExact(UploadAvatar.make({ file }))
        .resolve(UploadAvatar, NOT_SENT);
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
        .resolve(UploadAvatar, NOT_SENT);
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
      s.send(select).resolve(UploadAvatar, savedAs(imageUrl));
      expect(presentOf(s)).toMatchObject({ maybeImageUrl, avatar: { _tag: "Idle" } });
      s.send(select).resolve(UploadAvatar, NOT_SENT);
      expect(presentOf(s)?.maybeImageUrl).toEqual(maybeImageUrl);
    });
    await withLoaded((s) => {
      s.send(select).resolve(UploadAvatar, AvatarUploadOutcome.SentButNotSaved({ imageUrl }));
      expect(presentOf(s)).toMatchObject({
        maybeImageUrl,
        avatar: { _tag: "Rejected", message: "画像の保存に失敗しました" },
      });
    });
  });

  test("写真の結果が二重に届いても、最初の結果を保つ", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [pngOf("me.png")] })).resolve(
        UploadAvatar,
        savedAs("a"),
      );
      const sent = s.model;
      s.send(ProfileMessage.SettledUploadAvatar({ outcome: savedAs("b") })).send(
        ProfileMessage.SettledUploadAvatar({ outcome: NOT_SENT }),
      );
      expect(s.model).toEqual(sent);
    });
  });

  test("写真の送信が Unauthorized を受けたら、文言を出さずログイン画面への移動を頼む", async () => {
    await withLoaded((s) => {
      s.send(ProfileMessage.SelectedAvatarFiles({ files: [pngOf("me.png")] }))
        .resolve(UploadAvatar, AvatarUploadOutcome.NotSent({ failure: "Unauthorized" }))
        .emitted(PageEvents.RequiredSignIn());
      expect(presentOf(s)?.avatar._tag).toBe("Submitting");
    });
  });

  test("前に開いた画面の送信がまだ走っていれば、送信中として開き、2 枚目を送らず、その結果を待って出す", async () => {
    await runScoped(
      Effect.map(openedStory, (s) => {
        s.resolve(
          LoadSession,
          ProfileMessage.SucceededLoadSession({
            user: USER,
            isUploadingAvatar: true,
          }),
        )
          .expectExact(AwaitAvatarUpload)
          .keepPending(AwaitAvatarUpload)
          .send(ProfileMessage.SelectedAvatarFiles({ files: [pngOf("second.png")] }))
          .expectExact(AwaitAvatarUpload);
        expect(presentOf(s)?.avatar._tag).toBe("Submitting");
        s.resolve(AwaitAvatarUpload, savedAs("https://blob.example/first.png"));
        expect(presentOf(s)).toMatchObject({
          maybeImageUrl: Option.some("https://blob.example/first.png"),
          avatar: { _tag: "Idle" },
        });
      }),
    );
  });

  test("session を読む間に前の画面の送信が済んでも、読み始めた時に走っていれば、その結果を待つ", async () => {
    const sessionRead = Promise.withResolvers<Response>();
    const loaded = await runScoped(
      Effect.gen(function* () {
        const latest = yield* LatestAvatarUpload;
        const uploaded = yield* Deferred.make<AvatarUploadOutcome>();
        const upload = yield* Effect.forkChild(latest.run(Deferred.await(uploaded)), {
          startImmediately: true,
        });
        yield* answeringFetchWith(() => sessionRead.promise);
        const load = yield* Effect.forkChild(
          LoadSession.make().effect.pipe(Effect.provide(LoadSession.layer)),
          { startImmediately: true },
        );
        yield* Deferred.succeed(uploaded, savedAs("https://blob.example/first.png"));
        yield* Fiber.join(upload);
        sessionRead.resolve(Response.json(signedInWith(null).body));
        return yield* Fiber.join(load);
      }).pipe(Effect.provide(LatestAvatarUpload.layer)),
    );
    expect(loaded).toMatchObject({ _tag: "SucceededLoadSession", isUploadingAvatar: true });
  });

  test("写真の送信の途中で画面を離れて戻っても、送り終えて user に保存し、戻った画面にその写真を出す", async () => {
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
            const { play, reopen } = yield* openProfile({
              loadSession: LoadSession.layer,
            });
            yield* play.change(HtmlLocator.label("画像を変更"), { files: [pngOf("me.png")] });
            yield* play.expect(HtmlLocator.label("アップロード中…")).toExist();
            reopen();
            yield* play.expect(HtmlLocator.label("アップロード中…")).toExist();
            left.resolve();
            yield* Effect.promise(() => saved.promise);
            yield* play
              .expect(HtmlLocator.role("img", { name: USER.name }))
              .toHaveAttribute("src", UPLOADED_IMAGE_URL);
            return requests;
          }),
        ),
    );
    expect(sent.at(-1)).toBe(
      `/api/auth/update-user ${JSON.stringify({ image: UPLOADED_IMAGE_URL })}`,
    );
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
