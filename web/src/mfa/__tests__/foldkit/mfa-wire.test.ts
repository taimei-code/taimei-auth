import { describe, expect, test } from "bun:test";
import { Effect } from "effect";

import { replyingSpaHttpClient } from "../../../shared/__tests__/replying-spa-http-client";
import { Message, VerifyCode } from "../../pages/foldkit/MfaChallenge";

const wire = replyingSpaHttpClient();
const { answerWith } = wire;

const VISIT = 1;

const verify = () =>
  Effect.runPromise(
    VerifyCode({ visit: VISIT, code: "123456", kind: "totp" }).effect.pipe(
      Effect.provide(wire.layer),
    ),
  );

describe("MFA の API の応答の status と body から、画面に出す結果を選ぶ", () => {
  test("MFA チャレンジの確かめが 401 の ChallengeExpired を返すと、期限切れの失敗になる", async () => {
    answerWith(401, { _tag: "ChallengeExpired" });
    expect(await verify()).toEqual(
      Message.FailedVerifyCode({ visit: VISIT, failure: "ChallengeExpired" }),
    );
  });

  test("MFA チャレンジの確かめが空の redirect_url を返すと、遷移せずに想定外の失敗になる", async () => {
    answerWith(200, { redirect_url: "" });
    expect(await verify()).toEqual(
      Message.FailedVerifyCode({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("MFA チャレンジの確かめが本文の無い 400 を返すと、想定外の失敗になる", async () => {
    answerWith(400);
    expect(await verify()).toEqual(
      Message.FailedVerifyCode({ visit: VISIT, failure: "Unexpected" }),
    );
  });

  test("MFA チャレンジの確かめが試行枠の 429 (RateLimited) を返すと、回数の上限の失敗になる", async () => {
    answerWith(429, { _tag: "RateLimited" });
    expect(await verify()).toEqual(
      Message.FailedVerifyCode({ visit: VISIT, failure: "RateLimited" }),
    );
  });

  test("MFA チャレンジの確かめが redirect_url を返すと、その戻り先の成功になる", async () => {
    answerWith(200, { redirect_url: "https://app.example.com/" });
    expect(await verify()).toEqual(
      Message.SucceededVerifyCode({ visit: VISIT, redirectUrl: "https://app.example.com/" }),
    );
  });
});
