import { expect, test } from "bun:test";

import { init, type Model } from "../../pages/foldkit/SignInOrSignUp";

const model: Model = init({
  kind: "SignIn",
  purpose: {
    type: "Ordinary",
    target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
  },
  origin: "https://auth.taimei-code.com",
  otherPageHref: "/other",
  visit: 1,
}).model;

// @ts-expect-error 経路ごとの送信の field は無く、動いている経路は attempt の 1 つの値で読む
type _MagicLink = Model["magicLink"];

// @ts-expect-error 経路ごとの送信の field は無く、動いている経路は attempt の 1 つの値で読む
type _GitHub = Model["gitHub"];

// @ts-expect-error Magic Link を送り終えた表示も attempt の値で、別の form の field は無い
type _Form = Model["form"];

// @ts-expect-error Magic Link の送信中は経路の literal で表し、2 つ同時に動く値は書けない
const _twoRoutes: Model["attempt"] = { _tag: "Submitting", route: ["MagicLink", "GitHub"] };

// @ts-expect-error 経路は Magic Link、GitHub、パスキーの 3 つだけ
const _otherRoute: Model["attempt"] = { _tag: "Submitting", route: "Password" };

test("画面を開いた時は、どの経路も動いていない (経路ごとの field を読めないことは typecheck で検査する)", () => {
  expect(model.attempt).toEqual({ _tag: "Idle" });
});
