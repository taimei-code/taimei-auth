import { describe, expect, test } from "bun:test";
import { Deferred, type Duration, Effect, Fiber, Layer } from "effect";

import { advanceClock, runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import {
  AvatarUploadOutcome,
  BLOB_SEND_LIMIT,
  LatestAvatarUpload,
  UploadAvatar,
} from "../avatar-upload";
import {
  pngOf,
  UPLOAD_TOKEN_PATH,
  uploadAvatarOverGlobalFetch,
  UPLOADED_IMAGE_URL,
  whileAvatarUploadAnswers,
} from "./avatar-upload-answers";

const uploading = UploadAvatar.make({ file: pngOf("me.png") }).effect.pipe(
  Effect.provide(uploadAvatarOverGlobalFetch.pipe(Layer.provide(LatestAvatarUpload.layer))),
);

const upload = () => runScoped(uploading);

const SAVE_REQUEST = `/api/auth/update-user ${JSON.stringify({ image: UPLOADED_IMAGE_URL })}`;

describe("プロフィール写真の要求", () => {
  test("token を取り、写真を送り、その URL を user に保存する", async () => {
    const { uploaded, sent } = await whileAvatarUploadAnswers({}, async (requests) => ({
      uploaded: await upload(),
      sent: requests,
    }));
    expect(uploaded).toEqual(AvatarUploadOutcome.Saved({ imageUrl: UPLOADED_IMAGE_URL }));
    expect(sent).toEqual([UPLOAD_TOKEN_PATH, "PUT /blob/", SAVE_REQUEST]);
  });

  test.each([
    [401, { _tag: "Unauthorized" }, "Unauthorized"],
    [500, {}, "Unexpected"],
  ] as const)("token の要求が %s を受けたら、写真を送らず、理由を %s から %s にする", async (status, body, failure) => {
    expect(
      await whileAvatarUploadAnswers(
        { uploadToken: async () => Response.json(body, { status }) },
        async (requests) => ({ uploaded: await upload(), sent: requests }),
      ),
    ).toEqual({ uploaded: AvatarUploadOutcome.NotSent({ failure }), sent: [UPLOAD_TOKEN_PATH] });
  });

  test("写真の送信に失敗したら、user に保存しない", async () => {
    const { uploaded, sent } = await whileAvatarUploadAnswers(
      {
        sendBlob: () =>
          Response.json(
            { error: { code: "forbidden", message: "Access denied" } },
            { status: 403 },
          ),
      },
      async (requests) => ({ uploaded: await upload(), sent: requests }),
    );
    expect(uploaded).toEqual(AvatarUploadOutcome.NotSent({ failure: "Unexpected" }));
    expect(sent).not.toContain(SAVE_REQUEST);
  });

  const uploadStallingUntil = (stalled: Promise<void>, limit: Duration.Duration) =>
    runOnTestHost(
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(uploading, { startImmediately: true });
        yield* Effect.promise(() => stalled);
        yield* advanceClock(limit);
        return yield* Fiber.join(running);
      }),
    );

  test("写真の送信が応答しないままなら、上限の時間で打ち切り、送れなかったことにする", async () => {
    const stalled = Promise.withResolvers<void>();
    const sendBlob = () => {
      stalled.resolve();
      return new Promise<Response>(() => {});
    };
    expect(
      await whileAvatarUploadAnswers({ sendBlob }, () =>
        uploadStallingUntil(stalled.promise, BLOB_SEND_LIMIT),
      ),
    ).toEqual(AvatarUploadOutcome.NotSent({ failure: "Unexpected" }));
  });

  test("送った後の保存が応答しないままなら、上限の時間で打ち切り、送れた写真の URL を返す", async () => {
    const stalled = Promise.withResolvers<void>();
    const updateUser = () => {
      stalled.resolve();
      return new Promise<Response>(() => {});
    };
    expect(
      await whileAvatarUploadAnswers({ updateUser }, () =>
        uploadStallingUntil(stalled.promise, SPA_RESPONSE_LIMIT),
      ),
    ).toEqual(AvatarUploadOutcome.SentButNotSaved({ imageUrl: UPLOADED_IMAGE_URL }));
  });

  test("送った後の保存に失敗したら、送れた写真の URL を返す", async () => {
    const sentButNotSaved = AvatarUploadOutcome.SentButNotSaved({ imageUrl: UPLOADED_IMAGE_URL });
    for (const updateUser of [
      async () => Response.json({ message: "だめ" }, { status: 400 }),
      () => Promise.reject(new TypeError("network down")),
    ]) {
      expect(await whileAvatarUploadAnswers({ updateUser }, upload)).toEqual(sentButNotSaved);
    }
  });

  test("送った後の保存で session が切れていたら、ログインを求める理由にする", async () => {
    expect(
      await whileAvatarUploadAnswers(
        { updateUser: async () => Response.json({ message: "Unauthorized" }, { status: 401 }) },
        upload,
      ),
    ).toEqual(AvatarUploadOutcome.NotSent({ failure: "Unauthorized" }));
  });
});

describe("最後の写真の送信", () => {
  const SAVED = AvatarUploadOutcome.Saved({ imageUrl: UPLOADED_IMAGE_URL });

  const withLatest = <A>(body: (latest: LatestAvatarUpload["Service"]) => Effect.Effect<A>) =>
    runScoped(LatestAvatarUpload.use(body).pipe(Effect.provide(LatestAvatarUpload.layer)));

  test("送信中だけ走っていると答え、済んだ後に尋ねても結果を返す", async () => {
    await withLatest((latest) =>
      Effect.gen(function* () {
        expect(yield* latest.isRunning).toBe(false);
        const answer = yield* Deferred.make<AvatarUploadOutcome>();
        const running = yield* Effect.forkChild(latest.run(Deferred.await(answer)), {
          startImmediately: true,
        });
        expect(yield* latest.isRunning).toBe(true);
        yield* Deferred.succeed(answer, SAVED);
        expect(yield* Fiber.join(running)).toEqual(SAVED);
        expect(yield* latest.isRunning).toBe(false);
        expect(yield* latest.outcome).toEqual(SAVED);
      }),
    );
  });

  test("待っている画面が離れても送信は続き、後から結果を受け取れる", async () => {
    await withLatest((latest) =>
      Effect.gen(function* () {
        const answer = yield* Deferred.make<AvatarUploadOutcome>();
        const page = yield* Effect.forkChild(latest.run(Deferred.await(answer)), {
          startImmediately: true,
        });
        yield* Fiber.interrupt(page);
        expect(yield* latest.isRunning).toBe(true);
        yield* Deferred.succeed(answer, SAVED);
        expect(yield* latest.outcome).toEqual(SAVED);
      }),
    );
  });

  test("想定外の例外で終わった送信を、走っているままにしない", async () => {
    await withLatest((latest) =>
      Effect.gen(function* () {
        yield* Effect.exit(latest.run(Effect.die(new Error("壊れた"))));
        expect(yield* latest.isRunning).toBe(false);
      }),
    );
  });
});
