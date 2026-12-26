import { describe, expect } from "bun:test";
import { type Duration, Effect, Fiber, Layer } from "effect";

import { it, networkDown, passes, undeclared, type Wire } from "../../shared/__tests__/screen";
import { SPA_RESPONSE_LIMIT } from "../../shared/spa-http-client";
import {
  AvatarUploadOutcome,
  BLOB_SEND_LIMIT,
  LatestAvatarUpload,
  UploadAvatar,
} from "../avatar-upload";
import {
  blobStore,
  pngOf,
  UPDATE_USER,
  UPLOADED_IMAGE_URL,
  uploadingWire,
} from "./avatar-upload-answers";

const SENT_BUT_NOT_SAVED = AvatarUploadOutcome.SentButNotSaved({ imageUrl: UPLOADED_IMAGE_URL });
const NOT_SENT = AvatarUploadOutcome.NotSent({ failure: "Unexpected" });

const uploading = (api: Wire) =>
  api.connected.pipe(
    Effect.andThen(UploadAvatar.make({ file: pngOf("me.png") }).effect),
    Effect.provide(
      UploadAvatar.layer.pipe(Layer.provide(Layer.merge(LatestAvatarUpload.layer, api.layer))),
    ),
  );

const afterStalling = Effect.fnUntraced(function* (
  api: Wire,
  stalled: ReturnType<Wire["requested"]>,
  limit: Duration.Duration,
) {
  const running = yield* Effect.forkChild(uploading(api), { startImmediately: true });
  yield* stalled;
  yield* passes(limit);
  return yield* Fiber.join(running);
});

describe("プロフィール写真の送信", () => {
  it("写真の送信に失敗したら、user に保存しない", function* () {
    yield* blobStore(() =>
      Response.json({ error: { code: "forbidden", message: "Access denied" } }, { status: 403 }),
    );
    const api = uploadingWire();
    expect(yield* uploading(api)).toEqual(NOT_SENT);
    expect(api.countOf(UPDATE_USER)).toBe(0);
  });

  it("送った後の保存が通信の失敗なら、送れた写真の URL を返す", function* () {
    yield* blobStore();
    const api = uploadingWire({ [UPDATE_USER]: networkDown });
    expect(yield* uploading(api)).toEqual(SENT_BUT_NOT_SAVED);
  });

  it("送った後の保存で session が切れていたら、結果を返さずにログインを頼む", function* () {
    yield* blobStore();
    const api = uploadingWire({ [UPDATE_USER]: undeclared(401, "Unauthorized") });
    const running = yield* Effect.forkChild(uploading(api), { startImmediately: true });
    yield* api.requested(UPDATE_USER);
    expect([running.pollUnsafe(), api.signInRequired()]).toEqual([undefined, true]);
  });

  it("写真の送信が応答しないままなら、上限の時間で打ち切り、送れなかったことにする", function* () {
    const blob = yield* blobStore(() => new Promise<Response>(() => {}));
    expect(yield* afterStalling(uploadingWire(), blob.requested, BLOB_SEND_LIMIT)).toEqual(
      NOT_SENT,
    );
  });

  it("送った後の保存が応答しないままなら、上限の時間で打ち切り、送れた写真の URL を返す", function* () {
    yield* blobStore();
    const api = uploadingWire();
    api.hold(UPDATE_USER);
    const stalled = api.requested(UPDATE_USER);
    expect(yield* afterStalling(api, stalled, SPA_RESPONSE_LIMIT)).toEqual(SENT_BUT_NOT_SAVED);
  });
});

describe("最後の写真の送信", () => {
  it("想定外の例外で終わった送信を、走っているままにしない", function* () {
    const isRunning = yield* Effect.gen(function* () {
      const latest = yield* LatestAvatarUpload;
      yield* Effect.exit(latest.run(Effect.die(new Error("壊れた"))));
      return yield* latest.isRunning;
    }).pipe(Effect.provide(LatestAvatarUpload.layer));
    expect(isRunning).toBe(false);
  });
});
