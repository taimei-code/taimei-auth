import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Layer, Option, Predicate, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import type { SignInPurpose } from "@core/sign-in-params";

import { ENABLED } from "../../shared/__tests__/enabled";
import { PASSKEY_SIGN_IN_FAILURE_TEXTS, PasskeySignIn } from "../../passkey/passkey-sign-in";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { fieldRef } from "../../shared/focus-field";
import { routeHref } from "../../shared/route-href";
import {
  LoadPasskeyEntry,
  OtherPageLink,
  SendMagicLink,
  SignInOrSignUpPageEvents,
  SignInOrSignUpPageMessage,
  SignInOrSignUpPageNoDeps,
  SignInWithPasskey,
  type SignKind,
  StartGitHubSignIn,
} from "../pages/SignInOrSignUp";

const ORIGIN = "https://auth.taimei-code.com";
const TARGET = { service_name: "taimei", redirect_url: "https://app.taimei-code.com/" } as const;
const ORDINARY: SignInPurpose = { type: "Ordinary", target: TARGET };
const OTHER_PAGE_LINK = OtherPageLink.InApp({ href: routeHref({ href: () => "/other" }) });
const EMAIL = "user@example.com";
const NAME = "山田 太郎";

type PageSteps = Story.Steps<typeof SignInOrSignUpPageNoDeps>;

const propsOf = (kind: SignKind, purpose: SignInPurpose) => ({
  kind,
  purpose,
  origin: ORIGIN,
  canaryTokenId: undefined,
  otherPageLink: OTHER_PAGE_LINK,
});

const offersPasskey = (kind: SignKind, purpose: SignInPurpose) =>
  kind !== "SignUp" && purpose.type === "Ordinary";

const pageOf = (kind: SignKind, purpose: SignInPurpose = ORDINARY, passkeyIsShown = false) =>
  Effect.gen(function* () {
    const s = yield* Story.make(SignInOrSignUpPageNoDeps, propsOf(kind, purpose));
    if (offersPasskey(kind, purpose)) {
      s.expectExact(LoadPasskeyEntry).resolve(
        LoadPasskeyEntry,
        SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: passkeyIsShown }),
      );
    }
    return s;
  });

const filledPageOf = (kind: SignKind, purpose: SignInPurpose = ORDINARY) =>
  Effect.gen(function* () {
    const s = yield* pageOf(kind, purpose);
    return s
      .send(SignInOrSignUpPageMessage.UpdatedName({ value: NAME }))
      .send(SignInOrSignUpPageMessage.UpdatedEmail({ value: EMAIL }));
  });

const passkeyPageOf = () =>
  Effect.gen(function* () {
    const s = yield* pageOf("SignIn", ORDINARY, true);
    return s.send(SignInOrSignUpPageMessage.UpdatedEmail({ value: EMAIL }));
  });

const focusedKeysOf = (s: PageSteps) =>
  s.pending.flatMap(({ command }) =>
    Predicate.hasProperty(command.args, "ref") && Predicate.hasProperty(command.args.ref, "key")
      ? [command.args.ref.key]
      : [],
  );

const sentArgs = (s: PageSteps) => s.pending.map(({ command }) => command.args);

describe("Magic Link の送信", () => {
  test("ログイン画面は redirect_url を callback にして Magic Link を送り、成功で送信済みの表示になる", async () => {
    const sent = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignIn")).send(
          SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
        );
        s.expectExact(SendMagicLink);
        const args = sentArgs(s);
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        expect(s.model.attempt).toEqual({ _tag: "MagicLinkSent" });
        return args;
      }),
    );
    expect(sent).toEqual([
      { email: EMAIL, maybeName: Option.none(), callbackUrl: "https://app.taimei-code.com/" },
    ]);
  });

  test("再認証の入口は名前を付けず、redirect_url を callback にする", async () => {
    const sent = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("Reauthenticate", {
          ...ORDINARY,
          sign_up_url: "https://app.taimei-code.com/welcome",
        })).send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.expectExact(SendMagicLink);
        const args = sentArgs(s);
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        return args;
      }),
    );
    expect(sent).toEqual([
      { email: EMAIL, maybeName: Option.none(), callbackUrl: "https://app.taimei-code.com/" },
    ]);
  });

  test("新規登録画面は名前を付け、sign_up_url を callback にする", async () => {
    const sent = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignUp", {
          ...ORDINARY,
          sign_up_url: "https://app.taimei-code.com/welcome",
        })).send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.expectExact(SendMagicLink);
        const args = sentArgs(s);
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        return args;
      }),
    );
    expect(sent).toEqual([
      {
        email: EMAIL,
        maybeName: Option.some(NAME),
        callbackUrl: "https://app.taimei-code.com/welcome",
      },
    ]);
  });

  test("招待の token があれば、callback は招待の受諾の URL になる", async () => {
    const sent = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignIn", {
          type: "AcceptingInvitation",
          target: TARGET,
          invitation_token: "token-1",
        })).send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.expectExact(SendMagicLink);
        const args = sentArgs(s);
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        return args;
      }),
    );
    expect(sent).toEqual([
      {
        email: EMAIL,
        maybeName: Option.none(),
        callbackUrl: `${ORIGIN}/auth/signup/accept-invitation?invitation_token=token-1&service_name=taimei&redirect_url=${encodeURIComponent(TARGET.redirect_url)}`,
      },
    ]);
  });

  test("メールアドレスが空なら送らず、誤りを示してメールアドレスの欄へ focus する", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = (yield* pageOf("SignIn")).send(
          SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
        );
        s.expectExact(HtmlCommand.Focus);
        const focused = focusedKeysOf(s);
        const showsRequiredErrors = s.model.showsRequiredErrors;
        s.resolve(HtmlCommand.Focus, { found: true });
        return { focused, showsRequiredErrors };
      }),
    );
    expect(shown).toEqual({ focused: [fieldRef("email").key], showsRequiredErrors: true });
  });

  test("新規登録画面は名前が空なら送らず、名前の欄へ focus する", async () => {
    const focused = await runScoped(
      Effect.gen(function* () {
        const s = (yield* pageOf("SignUp"))
          .send(SignInOrSignUpPageMessage.UpdatedEmail({ value: EMAIL }))
          .send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.expectExact(HtmlCommand.Focus);
        const keys = focusedKeysOf(s);
        s.resolve(HtmlCommand.Focus, { found: true });
        return keys;
      }),
    );
    expect(focused).toEqual([fieldRef("name").key]);
  });

  test("送信中の二重の送信は、Magic Link も GitHub ももう一度は送らない", async () => {
    const issued = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignIn")).send(
          SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
        );
        s.expectExact(SendMagicLink).keepPending(SendMagicLink);
        s.send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.send(SignInOrSignUpPageMessage.ClickedGitHubSignIn());
        const count = s.pending.length;
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        return count;
      }),
    );
    expect(issued).toBe(1);
  });

  test("送信の失敗は文言を残し、もう一度送れる", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignIn")).send(
          SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
        );
        s.resolve(
          SendMagicLink,
          SignInOrSignUpPageMessage.FailedSendMagicLink({ message: "送れませんでした" }),
        );
        expect(s.model.attempt).toEqual({ _tag: "Rejected", message: "送れませんでした" });
        s.send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm())
          .expectExact(SendMagicLink)
          .resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
      }),
    );
  });
});

describe("GitHub での認証", () => {
  test("GitHub を始めると Magic Link の失敗の文言を消し、失敗すると GitHub の文言を出す", async () => {
    const started = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignIn")).send(
          SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
        );
        s.resolve(
          SendMagicLink,
          SignInOrSignUpPageMessage.FailedSendMagicLink({ message: "前の失敗" }),
        );
        s.send(SignInOrSignUpPageMessage.ClickedGitHubSignIn()).expectExact(StartGitHubSignIn);
        const args = sentArgs(s);
        const whileStarting = s.model.attempt;
        s.resolve(
          StartGitHubSignIn,
          SignInOrSignUpPageMessage.FailedStartGitHubSignIn({
            message: "GitHub ログインに失敗しました",
          }),
        );
        return { args, whileStarting, afterFailure: s.model.attempt };
      }),
    );
    expect(started).toEqual({
      args: [
        {
          callbackUrl: "https://app.taimei-code.com/",
          failedMessage: "GitHub ログインに失敗しました",
        },
      ],
      whileStarting: { _tag: "Submitting", route: "GitHub" },
      afterFailure: { _tag: "Rejected", message: "GitHub ログインに失敗しました" },
    });
  });

  test("再認証の入口の GitHub は、redirect_url を callback にしてログインの文言で始める", async () => {
    const args = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("Reauthenticate")).send(
          SignInOrSignUpPageMessage.ClickedGitHubSignIn(),
        );
        s.expectExact(StartGitHubSignIn);
        const started = sentArgs(s);
        s.resolve(StartGitHubSignIn, SignInOrSignUpPageMessage.SucceededStartGitHubSignIn());
        return started;
      }),
    );
    expect(args).toEqual([
      {
        callbackUrl: "https://app.taimei-code.com/",
        failedMessage: "GitHub ログインに失敗しました",
      },
    ]);
  });

  test("新規登録画面の GitHub の失敗の既定の文言はサインアップの文言", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = (yield* filledPageOf("SignUp")).send(
          SignInOrSignUpPageMessage.ClickedGitHubSignIn(),
        );
        s.expectExact(StartGitHubSignIn);
        const args = sentArgs(s);
        s.resolve(StartGitHubSignIn, SignInOrSignUpPageMessage.SucceededStartGitHubSignIn());
        return { args, attempt: s.model.attempt };
      }),
    );
    expect(shown).toEqual({
      args: [
        {
          callbackUrl: "https://app.taimei-code.com/",
          failedMessage: "GitHub サインアップに失敗しました",
        },
      ],
      attempt: { _tag: "Submitting", route: "GitHub" },
    });
  });
});

describe("パスキーのログインの入口", () => {
  const asksForPasskeyEntry = (kind: SignKind, purpose: SignInPurpose = ORDINARY) =>
    runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(SignInOrSignUpPageNoDeps, propsOf(kind, purpose));
        const asked = s.pending.length === 1;
        if (asked) {
          s.expectExact(LoadPasskeyEntry).resolve(
            LoadPasskeyEntry,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
          );
        }
        return asked;
      }),
    );

  test("ログイン画面は、開いた時にパスキーの入口を出すかを問い合わせる", async () => {
    expect(await asksForPasskeyEntry("SignIn")).toBe(true);
  });

  test("再認証の入口も、ログイン画面と同じくパスキーの入口を問い合わせる", async () => {
    expect(await asksForPasskeyEntry("Reauthenticate")).toBe(true);
  });

  test("新規登録画面と招待の token を受けたログイン画面は、パスキーの入口を問い合わせない", async () => {
    expect(await asksForPasskeyEntry("SignUp")).toBe(false);
    expect(
      await asksForPasskeyEntry("SignIn", {
        type: "AcceptingInvitation",
        target: TARGET,
        invitation_token: "token-1",
      }),
    ).toBe(false);
  });

  test("問い合わせの答えが偽なら、入口を出さない", async () => {
    const passkey = await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn", ORDINARY, false);
        return s.model.passkey._tag;
      }),
    );
    expect(passkey).toBe("Hidden");
  });

  test("古い画面の問い合わせの答えは、今の画面に入口を出さない", async () => {
    const gated = gatedPage();
    const asked = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
        play.root.setProps({ generation: 2 });
        yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
        const askedBeforeLateAnswer = gated.callsOf("LoadPasskeyEntry").length;
        yield* gated.release(
          "LoadPasskeyEntry",
          0,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
        );
        yield* play.expect(HtmlLocator.role("button", { name: "パスキーでログイン" })).toBeAbsent();
        yield* gated.release(
          "LoadPasskeyEntry",
          1,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
        );
        yield* play.expect(HtmlLocator.role("button", { name: "パスキーでログイン" })).toExist();
        return askedBeforeLateAnswer;
      }),
    );
    expect(asked).toBe(2);
  });
});

describe("パスキーでのログイン", () => {
  test("押すと redirect_url を渡してログインし、成功で遷移先を application に渡し、移るまで送信中のままにする", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = (yield* passkeyPageOf()).send(SignInOrSignUpPageMessage.ClickedPasskeySignIn());
        s.expectExact(SignInWithPasskey);
        const args = sentArgs(s);
        s.resolve(
          SignInWithPasskey,
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.SignedIn({ redirectUrl: "https://app.taimei-code.com/next" }),
          }),
        );
        const attempt = s.model.attempt;
        s.emitted(
          SignInOrSignUpPageEvents.SignedInWithPasskey({
            redirectUrl: "https://app.taimei-code.com/next",
          }),
        );
        return { args, attempt };
      }),
    );
    expect(shown).toEqual({
      args: [{ redirectUrl: "https://app.taimei-code.com/" }],
      attempt: { _tag: "Submitting", route: "Passkey" },
    });
  });

  test("送信中にもう一度押しても、Magic Link や GitHub を始めても、二重には送らない", async () => {
    const issued = await runScoped(
      Effect.gen(function* () {
        const s = (yield* passkeyPageOf()).send(SignInOrSignUpPageMessage.ClickedPasskeySignIn());
        s.expectExact(SignInWithPasskey).keepPending(SignInWithPasskey);
        s.send(SignInOrSignUpPageMessage.ClickedPasskeySignIn());
        s.send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm());
        s.send(SignInOrSignUpPageMessage.ClickedGitHubSignIn());
        const count = s.pending.length;
        settleSubmission(s, "passkey");
        return count;
      }),
    );
    expect(issued).toBe(1);
  });

  test("取り消しは誤りを出さずに戻し、失敗は理由を区別しない文言を出し、Magic Link を始めると消える", async () => {
    const attempts = await runScoped(
      Effect.gen(function* () {
        const s = (yield* passkeyPageOf()).send(SignInOrSignUpPageMessage.ClickedPasskeySignIn());
        s.resolve(
          SignInWithPasskey,
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.Cancelled(),
          }),
        );
        const afterCancel = s.model.attempt;
        s.send(SignInOrSignUpPageMessage.ClickedPasskeySignIn()).resolve(
          SignInWithPasskey,
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.Failed({ failure: "Unexpected" }),
          }),
        );
        const afterFailure = s.model.attempt;
        s.send(SignInOrSignUpPageMessage.SubmittedMagicLinkForm()).resolve(
          SendMagicLink,
          SignInOrSignUpPageMessage.SucceededSendMagicLink(),
        );
        return { afterCancel, afterFailure, afterMagicLink: s.model.attempt };
      }),
    );
    expect(attempts).toEqual({
      afterCancel: { _tag: "Idle" },
      afterFailure: { _tag: "Rejected", message: PASSKEY_SIGN_IN_FAILURE_TEXTS.Unexpected },
      afterMagicLink: { _tag: "MagicLinkSent" },
    });
  });

  test("古い画面の取り消しと失敗は、今の画面の状態を変えない", async () => {
    for (const result of [
      PasskeySignIn.Cancelled(),
      PasskeySignIn.Failed({ failure: "Unexpected" }),
    ]) {
      const gated = gatedPage();
      const signedInTo = await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
          yield* gated.release(
            "LoadPasskeyEntry",
            0,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
          );
          yield* play.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
          play.root.setProps({ generation: 2 });
          yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
          yield* gated.release(
            "LoadPasskeyEntry",
            1,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
          );
          yield* play.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
          yield* gated.release(
            "SignInWithPasskey",
            0,
            SignInOrSignUpPageMessage.CompletedSignInWithPasskey({ result }),
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: "パスキーでログイン" }))
            .toHaveAttributes({ "aria-disabled": "true" });
          yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
          return play.root.model()?.signedInTo;
        }),
      );
      expect(signedInTo).toEqual([]);
    }
  });

  test("ログインの途中で別の訪問に移っても、成功したログインは遷移先を application に渡す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignUp");
        s.send(
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.SignedIn({ redirectUrl: "https://app.taimei-code.com/" }),
          }),
        ).emitted(
          SignInOrSignUpPageEvents.SignedInWithPasskey({
            redirectUrl: "https://app.taimei-code.com/",
          }),
        );
      }),
    );
  });

  test("離れた画面に届いたパスキーの成功は、遷移先を application に渡さない", async () => {
    const gated = gatedPage();
    const signedInTo = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
        yield* gated.release(
          "LoadPasskeyEntry",
          0,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
        );
        yield* play.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
        play.root.setProps({ generation: 2 });
        yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
        yield* gated.release(
          "SignInWithPasskey",
          0,
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.SignedIn({ redirectUrl: "https://app.taimei-code.com/next" }),
          }),
        );
        yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
        return play.root.model()?.signedInTo;
      }),
    );
    expect(signedInTo).toEqual([]);
  });

  test("入口が出ていない時に押しても、ログインを始めない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* pageOf("SignIn");
        s.send(SignInOrSignUpPageMessage.ClickedPasskeySignIn()).expectNone();
      }),
    );
  });
});

const SIGNED_IN = PasskeySignIn.SignedIn({ redirectUrl: "https://app.taimei-code.com/next" });

const readyPage = () =>
  Effect.gen(function* () {
    const s = yield* pageOf("SignIn", ORDINARY, true);
    return s.send(SignInOrSignUpPageMessage.UpdatedEmail({ value: "user@example.com" }));
  });

const STARTS = {
  magicLink: SignInOrSignUpPageMessage.SubmittedMagicLinkForm(),
  gitHub: SignInOrSignUpPageMessage.ClickedGitHubSignIn(),
  passkey: SignInOrSignUpPageMessage.ClickedPasskeySignIn(),
};

const SUBMITTED_COMMAND = {
  magicLink: SendMagicLink,
  gitHub: StartGitHubSignIn,
  passkey: SignInWithPasskey,
};

type StartKey = keyof typeof STARTS;

const START_KEYS = ["magicLink", "gitHub", "passkey"] as const satisfies ReadonlyArray<StartKey>;

const settleSubmission = (s: PageSteps, start: StartKey) => {
  switch (start) {
    case "magicLink":
      return s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
    case "gitHub":
      return s.resolve(StartGitHubSignIn, SignInOrSignUpPageMessage.SucceededStartGitHubSignIn());
    case "passkey":
      return s.resolve(
        SignInWithPasskey,
        SignInOrSignUpPageMessage.CompletedSignInWithPasskey({ result: PasskeySignIn.Cancelled() }),
      );
  }
};

const submittingOn = (start: StartKey) =>
  Effect.gen(function* () {
    const s = (yield* readyPage()).send(STARTS[start]);
    return s.expectExact(SUBMITTED_COMMAND[start]);
  });

const staysSingleWhileSubmitting = async (route: StartKey) => {
  const issued = await runScoped(
    Effect.gen(function* () {
      const s = yield* submittingOn(route);
      s.keepPending(SUBMITTED_COMMAND[route]);
      const sending = s.model;
      for (const start of START_KEYS) {
        s.send(STARTS[start]);
        expect(s.model).toEqual(sending);
      }
      const count = s.pending.length;
      settleSubmission(s, route);
      return count;
    }),
  );
  expect(issued).toBe(1);
};

describe("送信の排他", () => {
  test("Magic Link の送信中は、Magic Link も GitHub もパスキーも、始めない", async () => {
    await staysSingleWhileSubmitting("magicLink");
  });

  test("GitHub の送信中は、Magic Link も GitHub もパスキーも、始めない", async () => {
    await staysSingleWhileSubmitting("gitHub");
  });

  test("パスキーの送信中は、Magic Link も GitHub もパスキーも、始めない", async () => {
    await staysSingleWhileSubmitting("passkey");
  });
});

describe("パスキーの入口が出ていない画面", () => {
  test("入口を出す答えが来る前と、偽の答えの後は、押す操作が届いても、始めず画面を変えない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const unanswered = yield* Story.make(SignInOrSignUpPageNoDeps, propsOf("SignIn", ORDINARY));
        unanswered.expectExact(LoadPasskeyEntry).keepPending(LoadPasskeyEntry);
        unanswered.send(SignInOrSignUpPageMessage.UpdatedEmail({ value: EMAIL }));
        const beforeAnswer = unanswered.model;
        unanswered.send(SignInOrSignUpPageMessage.ClickedPasskeySignIn());
        expect(unanswered.pending).toHaveLength(1);
        expect(unanswered.model).toEqual(beforeAnswer);
        unanswered.resolve(
          LoadPasskeyEntry,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
        );
        const declined = unanswered.model;
        unanswered.send(SignInOrSignUpPageMessage.ClickedPasskeySignIn()).expectNone();
        expect(unanswered.model).toEqual(declined);
      }),
    );
  });
});

describe("古い画面の結果", () => {
  test("Magic Link の送信中に届いた古い画面の成功と失敗は、今の画面を変えない", async () => {
    for (const late of [
      SignInOrSignUpPageMessage.SucceededSendMagicLink(),
      SignInOrSignUpPageMessage.FailedSendMagicLink({ message: "古い失敗" }),
    ]) {
      const gated = gatedPage();
      const sentTwice = await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
          yield* gated.release(
            "LoadPasskeyEntry",
            0,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
          );
          yield* play.type(HtmlLocator.label("メールアドレス"), EMAIL);
          yield* play.submit(HtmlLocator.role("form"));
          play.root.setProps({ generation: 2 });
          yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
          yield* gated.release(
            "LoadPasskeyEntry",
            1,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
          );
          yield* play.type(HtmlLocator.label("メールアドレス"), EMAIL);
          yield* play.submit(HtmlLocator.role("form"));
          yield* gated.release("SendMagicLink", 0, late);
          yield* play.expect(HtmlLocator.label("メールアドレス")).toBeDisabled();
          yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
          return gated.callsOf("SendMagicLink").length;
        }),
      );
      expect(sentTwice).toBe(2);
    }
  });

  test("古い画面の送信の結果は、今の画面を変えない", async () => {
    const gated = gatedPage();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
        yield* gated.release(
          "LoadPasskeyEntry",
          0,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
        );
        yield* play.type(HtmlLocator.label("メールアドレス"), EMAIL);
        yield* play.submit(HtmlLocator.role("form"));
        play.root.setProps({ generation: 2 });
        yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
        yield* gated.release(
          "LoadPasskeyEntry",
          1,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
        );
        yield* gated.release(
          "SendMagicLink",
          0,
          SignInOrSignUpPageMessage.SucceededSendMagicLink(),
        );
        yield* play.expect(HtmlLocator.label("メールアドレス")).toHaveValue("");
        yield* play.expect(HtmlLocator.label("メールアドレス")).toHaveAttributes(ENABLED);
        yield* play.expect(Locator.text(EMAIL)).toBeAbsent();
      }),
    );
  });

  test("GitHub の送信中に届いた古い画面の失敗は、今の画面を変えない", async () => {
    const gated = gatedPage();
    await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
        yield* gated.release(
          "LoadPasskeyEntry",
          0,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
        );
        yield* play.click(HtmlLocator.role("button", { name: "GitHub でログイン" }));
        play.root.setProps({ generation: 2 });
        yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
        yield* gated.release(
          "LoadPasskeyEntry",
          1,
          SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: false }),
        );
        yield* play.click(HtmlLocator.role("button", { name: "GitHub でログイン" }));
        yield* gated.release(
          "StartGitHubSignIn",
          0,
          SignInOrSignUpPageMessage.FailedStartGitHubSignIn({ message: "古い失敗" }),
        );
        yield* play
          .expect(HtmlLocator.role("button", { name: "GitHub でログイン" }))
          .toHaveAttributes({ "aria-disabled": "true" });
        yield* play.expect(Locator.text("古い失敗")).toBeAbsent();
      }),
    );
  });

  test("パスキーの送信中に届いた古い画面の取り消しと失敗は、今の画面を変えない", async () => {
    for (const result of [
      PasskeySignIn.Cancelled(),
      PasskeySignIn.Failed({ failure: "Unexpected" }),
    ]) {
      const gated = gatedPage();
      const signedInTo = await runOnTestHost(
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(gated.KeyedParent, { generation: 1 });
          yield* gated.release(
            "LoadPasskeyEntry",
            0,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
          );
          yield* play.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
          play.root.setProps({ generation: 2 });
          yield* play.expect(HtmlLocator.label("メールアドレス")).toExist();
          yield* gated.release(
            "LoadPasskeyEntry",
            1,
            SignInOrSignUpPageMessage.CompletedLoadPasskeyEntry({ isShown: true }),
          );
          yield* play.click(HtmlLocator.role("button", { name: "パスキーでログイン" }));
          yield* gated.release(
            "SignInWithPasskey",
            0,
            SignInOrSignUpPageMessage.CompletedSignInWithPasskey({ result }),
          );
          yield* play
            .expect(HtmlLocator.role("button", { name: "パスキーでログイン" }))
            .toHaveAttributes({ "aria-disabled": "true" });
          yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
          return play.root.model()?.signedInTo;
        }),
      );
      expect(signedInTo).toEqual([]);
    }
  });

  test("パスキーの成功は、古い画面でも、どの経路が送信中でも、遷移先を application に渡して送信中のまま残る", async () => {
    for (const start of START_KEYS) {
      const kept = await runScoped(
        Effect.gen(function* () {
          const s = yield* submittingOn(start);
          s.keepPending(SUBMITTED_COMMAND[start]);
          const sending = s.model;
          s.send(
            SignInOrSignUpPageMessage.CompletedSignInWithPasskey({ result: SIGNED_IN }),
          ).emitted(
            SignInOrSignUpPageEvents.SignedInWithPasskey({
              redirectUrl: "https://app.taimei-code.com/next",
            }),
          );
          const after = s.model;
          settleSubmission(s, start);
          return { sending, after };
        }),
      );
      expect(kept.after).toEqual(kept.sending);
      expect(kept.after.attempt._tag).toBe("Submitting");
    }
  });
});

describe("送信の結果の受け方", () => {
  test("Magic Link の送信中に別の経路の結果が届いても、動いていない画面に結果が届いても、状態を変えない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const sendingMagicLink = yield* submittingOn("magicLink");
        sendingMagicLink.keepPending(SendMagicLink);
        const sending = sendingMagicLink.model;
        const results = [
          SignInOrSignUpPageMessage.FailedStartGitHubSignIn({ message: "GitHub の失敗" }),
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.Failed({ failure: "Unexpected" }),
          }),
          SignInOrSignUpPageMessage.CompletedSignInWithPasskey({
            result: PasskeySignIn.Cancelled(),
          }),
        ];
        for (const result of results) {
          sendingMagicLink.send(result);
          expect(sendingMagicLink.model).toEqual(sending);
        }
        settleSubmission(sendingMagicLink, "magicLink");
        const idle = yield* readyPage();
        const idleModel = idle.model;
        for (const result of [
          ...results,
          SignInOrSignUpPageMessage.SucceededSendMagicLink(),
          SignInOrSignUpPageMessage.FailedSendMagicLink({ message: "Magic Link の失敗" }),
        ]) {
          idle.send(result).expectNone();
          expect(idle.model).toEqual(idleModel);
        }
      }),
    );
  });

  test("Magic Link を送り終えた画面に開始の操作が届いても、Command を返さず、状態を変えない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingOn("magicLink");
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        const sent = s.model;
        for (const start of Object.values(STARTS)) {
          s.send(start).expectNone();
          expect(s.model).toEqual(sent);
        }
      }),
    );
  });

  test("同じ結果が二重に届いても、2 回目は状態を変えない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingOn("magicLink");
        s.resolve(SendMagicLink, SignInOrSignUpPageMessage.SucceededSendMagicLink());
        const sent = s.model;
        s.send(
          SignInOrSignUpPageMessage.FailedSendMagicLink({ message: "二重の失敗" }),
        ).expectNone();
        expect(s.model).toEqual(sent);
      }),
    );
  });
});

const KeyedParentMessage = UiSchema.TaggedEnum({
  SignedInWithPasskeySignInOrSignUpPage: { redirectUrl: Schema.String },
});

function gatedPage() {
  type Call = Readonly<{
    name: string;
    reply: Deferred.Deferred<typeof SignInOrSignUpPageMessage.Type>;
  }>;
  const calls: Array<Call> = [];
  const gate = (name: string) =>
    Effect.suspend(() => {
      const reply = Deferred.makeUnsafe<typeof SignInOrSignUpPageMessage.Type>();
      calls.push({ name, reply });
      return Deferred.await(reply);
    });
  const GatedPage = SignInOrSignUpPageNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        SendMagicLink.toLayer(() => gate("SendMagicLink")),
        StartGitHubSignIn.toLayer(() => gate("StartGitHubSignIn")),
        LoadPasskeyEntry.toLayer(() => gate("LoadPasskeyEntry")),
        SignInWithPasskey.toLayer(() => gate("SignInWithPasskey")),
      ),
    ),
  );
  const KeyedParent = Html.component({
    name: "KeyedSignInOrSignUpParent",
    props: Schema.Struct({ generation: Schema.Int }),
    model: Schema.Struct({ signedInTo: Schema.Array(Schema.String) }),
    message: KeyedParentMessage,
  }).make({
    init: () => ({ signedInTo: [] }),
    update: {
      SignedInWithPasskeySignInOrSignUpPage: ($, { redirectUrl }) =>
        $.evolve({ signedInTo: (urls) => [...urls, redirectUrl] }),
    },
    view: (h) =>
      GatedPage(h, {
        key: String(h.props.generation),
        props: propsOf("SignIn", ORDINARY),
        onEmit: {
          SignedInWithPasskey: ({ redirectUrl }) =>
            KeyedParentMessage.SignedInWithPasskeySignInOrSignUpPage({ redirectUrl }),
        },
      }),
  });
  const callsOf = (name: string) => calls.filter((call) => call.name === name);
  return {
    KeyedParent,
    callsOf,
    release: (name: string, nth: number, message: typeof SignInOrSignUpPageMessage.Type) =>
      Effect.suspend(() => {
        const call = callsOf(name)[nth];
        return call === undefined
          ? Effect.die(new Error(`${name} の ${nth} 回目の呼び出しが無い`))
          : Deferred.succeed(call.reply, message);
      }),
  };
}
