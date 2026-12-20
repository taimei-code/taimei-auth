import { expect, test } from "bun:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator } from "effect/ui/html/testing";

import { OtherPageLink, SignInOrSignUpPage } from "../../auth/pages/SignInOrSignUp";
import { SignUpCompanyPage } from "../../company/pages/SignUpCompany";
import { MfaChallengePage } from "../../mfa/pages/MfaChallenge";
import { routeHref } from "../../shared/route-href";
import { runOnTestHost } from "../../shared/__tests__/effect-ui-runners";
import { playAuthAppAt } from "./auth-app-play";

const MfaParentMessage = UiSchema.TaggedEnum({
  PassedChallengeMfaChallengePage: { redirectUrl: Schema.String },
});

const props = { signInHref: routeHref({ href: () => "/auth" }) };

const MfaParentHandlingEveryEvent = Html.component({
  name: "MfaParentHandlingEveryEvent",
  model: Schema.Struct({}),
  message: MfaParentMessage,
}).make({
  init: () => ({}),
  update: {
    PassedChallengeMfaChallengePage: ($) => $.model,
  },
  view: (h) =>
    MfaChallengePage(h, {
      props,
      onEmit: {
        PassedChallenge: ({ redirectUrl }) =>
          MfaParentMessage.PassedChallengeMfaChallengePage({ redirectUrl }),
      },
    }),
});

const MfaParentMissingAnEventHandler = Html.component({
  name: "MfaParentMissingAnEventHandler",
  model: Schema.Struct({}),
  message: MfaParentMessage,
}).make({
  init: () => ({}),
  update: {
    PassedChallengeMfaChallengePage: ($) => $.model,
  },
  view: (h) =>
    MfaChallengePage(h, {
      props,
      // @ts-expect-error PassedChallenge の handler が無いと、子の events を受け漏らす親は型エラーになる
      onEmit: {},
    }),
});

test("MFA チャレンジの URL を開くと、その route と page の model を持つ 1 つの画面になる", async () => {
  const opened = await runOnTestHost(
    playAuthAppAt("/auth/mfa", ({ play }) =>
      Effect.gen(function* () {
        yield* play.expect(HtmlLocator.role("heading", { name: "多要素認証 (MFA)" })).toExist();
        return play.root.model();
      }),
    ),
  );
  expect(opened).toMatchObject({ route: { _tag: "MfaChallenge" } });
});

test("MFA チャレンジの子の events の handler を欠いた親は型エラーになる (typecheck で検査する)", () => {
  expect([MfaParentHandlingEveryEvent, MfaParentMissingAnEventHandler]).toHaveLength(2);
});

const SignUpCompanyParentMessage = UiSchema.TaggedEnum({
  ConfirmedCompanyMembershipSignUpCompanyPage: { redirectUrl: Schema.String },
  RequiredSignInSignUpCompanyPage: {},
  SignedOutSignUpCompanyPage: {},
});

const signUpCompanyProps = { redirectUrl: "/account" };

const SignUpCompanyParentHandlingEveryEvent = Html.component({
  name: "SignUpCompanyParentHandlingEveryEvent",
  model: Schema.Struct({}),
  message: SignUpCompanyParentMessage,
}).make({
  init: () => ({}),
  update: {
    ConfirmedCompanyMembershipSignUpCompanyPage: ($) => $.model,
    RequiredSignInSignUpCompanyPage: ($) => $.model,
    SignedOutSignUpCompanyPage: ($) => $.model,
  },
  view: (h) =>
    SignUpCompanyPage(h, {
      props: signUpCompanyProps,
      onEmit: {
        ConfirmedCompanyMembership: ({ redirectUrl }) =>
          SignUpCompanyParentMessage.ConfirmedCompanyMembershipSignUpCompanyPage({ redirectUrl }),
        RequiredSignIn: () => SignUpCompanyParentMessage.RequiredSignInSignUpCompanyPage(),
        SignedOut: () => SignUpCompanyParentMessage.SignedOutSignUpCompanyPage(),
      },
    }),
});

const SignUpCompanyParentMissingAnEventHandler = Html.component({
  name: "SignUpCompanyParentMissingAnEventHandler",
  model: Schema.Struct({}),
  message: SignUpCompanyParentMessage,
}).make({
  init: () => ({}),
  update: {
    ConfirmedCompanyMembershipSignUpCompanyPage: ($) => $.model,
    RequiredSignInSignUpCompanyPage: ($) => $.model,
    SignedOutSignUpCompanyPage: ($) => $.model,
  },
  view: (h) =>
    SignUpCompanyPage(h, {
      props: signUpCompanyProps,
      // @ts-expect-error SignedOut の handler が無いと、子の events を受け漏らす親は型エラーになる
      onEmit: {
        ConfirmedCompanyMembership: ({ redirectUrl }) =>
          SignUpCompanyParentMessage.ConfirmedCompanyMembershipSignUpCompanyPage({ redirectUrl }),
        RequiredSignIn: () => SignUpCompanyParentMessage.RequiredSignInSignUpCompanyPage(),
      },
    }),
});

test("事業所の登録の子の events の handler を 1 つ欠いた親は型エラーになる (typecheck で検査する)", () => {
  expect([
    SignUpCompanyParentHandlingEveryEvent,
    SignUpCompanyParentMissingAnEventHandler,
  ]).toHaveLength(2);
});

const SignInOrSignUpParentMessage = UiSchema.TaggedEnum({
  SignedInWithPasskeySignInOrSignUpPage: { redirectUrl: Schema.String },
});

const signInProps = {
  kind: "SignIn",
  purpose: {
    type: "Ordinary",
    target: { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" },
  },
  origin: "https://auth.taimei-code.com",
  canaryTokenId: undefined,
  otherPageLink: OtherPageLink.InApp({ href: routeHref({ href: () => "/auth/signup" }) }),
} as const;

const ParentHandlingEveryEvent = Html.component({
  name: "SignInOrSignUpParentHandlingEveryEvent",
  model: Schema.Struct({}),
  message: SignInOrSignUpParentMessage,
}).make({
  init: () => ({}),
  update: { SignedInWithPasskeySignInOrSignUpPage: ($) => $.model },
  view: (h) =>
    SignInOrSignUpPage(h, {
      props: signInProps,
      onEmit: {
        SignedInWithPasskey: ({ redirectUrl }) =>
          SignInOrSignUpParentMessage.SignedInWithPasskeySignInOrSignUpPage({ redirectUrl }),
      },
    }),
});

const ParentMissingAnEventHandler = Html.component({
  name: "SignInOrSignUpParentMissingAnEventHandler",
  model: Schema.Struct({}),
  message: SignInOrSignUpParentMessage,
}).make({
  init: () => ({}),
  update: { SignedInWithPasskeySignInOrSignUpPage: ($) => $.model },
  view: (h) =>
    SignInOrSignUpPage(h, {
      props: signInProps,
      // @ts-expect-error SignedInWithPasskey の handler が無いと、子の events を受け漏らす親は型エラーになる
      onEmit: {},
    }),
});

test("共通ログイン画面の events の handler を欠いた親は型エラーになる (typecheck で検査する)", () => {
  expect([ParentHandlingEveryEvent, ParentMissingAnEventHandler]).toHaveLength(2);
});
