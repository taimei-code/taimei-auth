import { expect, test } from "bun:test";
import { Effect } from "effect";
import type { Component } from "effect/ui";
import { Story } from "effect/ui/testing";

import { routeHref } from "../../shared/route-href";
import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { OtherPageLink, SignInOrSignUpPageNoDeps } from "../pages/SignInOrSignUp";

type Model = Component.Model<typeof SignInOrSignUpPageNoDeps>;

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

// @ts-expect-error 画面の種類は props で受け、Model には持たない
type _Kind = Model["kind"];

// @ts-expect-error 戻り先を含む purpose は props で受け、Model には持たない
type _Purpose = Model["purpose"];

// @ts-expect-error もう一方の画面への link は props の otherPageLink で受け、Model には持たない
type _OtherPageHref = Model["otherPageHref"];

// @ts-expect-error 画面の作り直しは親の key が決め、Model に訪問の番号は持たない
type _Visit = Model["visit"];

test("画面を開いた時は、どの経路も動いていない (経路ごとの field を読めないことは typecheck で検査する)", async () => {
  const attempt = await runScoped(
    Story.make(SignInOrSignUpPageNoDeps, {
      kind: "SignUp",
      purpose: {
        type: "Ordinary",
        target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
      },
      origin: "https://auth.taimei-code.com",
      canaryTokenId: undefined,
      otherPageLink: OtherPageLink.InApp({ href: routeHref({ href: () => "/other" }) }),
    }).pipe(Effect.map((s) => s.model.attempt)),
  );
  expect(attempt).toEqual({ _tag: "Idle" });
});
