import { describe, expect, test } from "bun:test";
import { Effect, Layer } from "effect";

import {
  recordingSpaHttpClient,
  replyingSpaHttpClient,
} from "../../shared/__tests__/replying-spa-http-client";
import * as MfaDisabling from "../foldkit/mfa-disabling";
import * as MfaEnrollment from "../foldkit/mfa-enrollment";
import { DisableMfa, MfaDisablingMessage } from "../mfa-disabling";
import { EnrollMfa, MfaEnrollmentMessage } from "../mfa-enrollment";
import { MfaChallengePageMessage, VerifyCode } from "../pages/MfaChallenge";

const wire = replyingSpaHttpClient();
const { answerWith } = wire;

const VISIT = 1;

const verify = () =>
  Effect.runPromise(
    VerifyCode.make({ code: "123456", kind: "totp" }).effect.pipe(
      Effect.provide(VerifyCode.layer.pipe(Layer.provide(wire.layer))),
    ),
  );

const REQUEST_NUMBER = 1;

describe("MFA の API の応答の status と body から、画面に出す結果を選ぶ", () => {
  test("MFA チャレンジの確かめが 401 の ChallengeExpired を返すと、期限切れの失敗になる", async () => {
    answerWith(401, { _tag: "ChallengeExpired" });
    expect(await verify()).toEqual(
      MfaChallengePageMessage.FailedVerifyCode({ failure: "ChallengeExpired" }),
    );
  });

  test("MFA チャレンジの確かめが空の redirect_url を返すと、遷移せずに想定外の失敗になる", async () => {
    answerWith(200, { redirect_url: "" });
    expect(await verify()).toEqual(
      MfaChallengePageMessage.FailedVerifyCode({ failure: "Unexpected" }),
    );
  });

  test("MFA チャレンジの確かめが本文の無い 400 を返すと、想定外の失敗になる", async () => {
    answerWith(400);
    expect(await verify()).toEqual(
      MfaChallengePageMessage.FailedVerifyCode({ failure: "Unexpected" }),
    );
  });

  test("MFA チャレンジの確かめが試行枠の 429 (RateLimited) を返すと、回数の上限の失敗になる", async () => {
    answerWith(429, { _tag: "RateLimited" });
    expect(await verify()).toEqual(
      MfaChallengePageMessage.FailedVerifyCode({ failure: "RateLimited" }),
    );
  });

  test("MFA チャレンジの確かめが redirect_url を返すと、その戻り先の成功になる", async () => {
    answerWith(200, { redirect_url: "https://app.example.com/" });
    expect(await verify()).toEqual(
      MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: "https://app.example.com/" }),
    );
  });

  test("無効化が試行枠の 429 (RateLimited) を返すと、回数の上限の失敗になる", async () => {
    answerWith(429, { _tag: "RateLimited" });
    expect(
      await Effect.runPromise(
        MfaDisabling.DisableMfa({
          visit: VISIT,
          requestNumber: REQUEST_NUMBER,
          code: "123456",
          kind: "totp",
        }).effect.pipe(Effect.provide(wire.layer)),
      ),
    ).toEqual(
      MfaDisabling.Message.FailedDisableMfa({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "RateLimited",
      }),
    );
  });

  test("登録が 409 の AlreadyEnabled を返すと、再読み込みの案内の失敗になる", async () => {
    answerWith(409, { _tag: "AlreadyEnabled" });
    expect(
      await Effect.runPromise(
        MfaEnrollment.EnrollMfa({ visit: VISIT, requestNumber: REQUEST_NUMBER }).effect.pipe(
          Effect.provide(wire.layer),
        ),
      ),
    ).toEqual(
      MfaEnrollment.Message.FailedEnrollMfa({
        visit: VISIT,
        requestNumber: REQUEST_NUMBER,
        failure: "AlreadyEnabled",
      }),
    );
  });

  const enrolled = () =>
    Effect.runPromise(
      EnrollMfa.make().effect.pipe(Effect.provide(EnrollMfa.layer.pipe(Layer.provide(wire.layer)))),
    );

  const disabledWith = (layer: typeof wire.layer) =>
    Effect.runPromise(
      DisableMfa.make({ code: "123456", kind: "totp" }).effect.pipe(
        Effect.provide(DisableMfa.layer.pipe(Layer.provide(layer))),
      ),
    );

  test("effect/ui の無効化が試行枠の 429 (RateLimited) を返すと、回数の上限の失敗になる", async () => {
    answerWith(429, { _tag: "RateLimited" });
    expect(await disabledWith(wire.layer)).toEqual(
      MfaDisablingMessage.FailedDisableMfa({ failure: "RateLimited" }),
    );
  });

  test("effect/ui の無効化はコードと種類を送り、成功すると無効化できたことになる", async () => {
    const api = recordingSpaHttpClient(() => ({ ok: true }));
    expect(await disabledWith(api.layer)).toEqual(MfaDisablingMessage.SucceededDisableMfa());
    expect(api.sent).toEqual([
      { path: "/api/account/mfa/disable", body: { code: "123456", kind: "totp" } },
    ]);
  });

  test("effect/ui の登録が 409 の AlreadyEnabled を返すと、再読み込みの案内の失敗になる", async () => {
    answerWith(409, { _tag: "AlreadyEnabled" });
    expect(await enrolled()).toEqual(
      MfaEnrollmentMessage.FailedEnrollMfa({ failure: "AlreadyEnabled" }),
    );
  });
});
