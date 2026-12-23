import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { RouteHref, routeHref } from "../../shared/route-href";
import { MFA_FAILURE_MESSAGES } from "../mfa-failure-messages";
import {
  LoadChallengeState,
  MfaChallengePageEvents,
  MfaChallengePageMessage,
  MfaChallengePageNoDeps,
  VerifyCode,
} from "../pages/MfaChallenge";

const SIGN_IN_HREF = routeHref({ href: () => "/auth?service_name=accounts&redirect_url=x" });
const FOUND = { found: true };

const opened = () => Story.make(MfaChallengePageNoDeps, { signInHref: SIGN_IN_HREF });

const entering = Effect.gen(function* () {
  const s = yield* opened();
  s.resolve(
    LoadChallengeState,
    MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
  );
  return s;
});

const submittingCode = (code: string) =>
  Effect.gen(function* () {
    const s = yield* entering;
    s.send(MfaChallengePageMessage.UpdatedCode({ value: code }));
    s.send(MfaChallengePageMessage.SubmittedCode());
    return s;
  });

describe("MFA チャレンジの状態の読み込み", () => {
  test("開くと状態を読みに行く", async () => {
    const issued = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.expectExact(LoadChallengeState);
        const issued = s.pending.length;
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true }),
        );
        return issued;
      }),
    );
    expect(issued).toBe(1);
  });

  test.each([
    [true, "Entering"],
    [false, "Expired"],
  ] as const)("保留中が %s なら %s になる", async (isPending, phase) => {
    const tag = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.SucceededLoadChallengeState({ isPending }),
        );
        return s.model.phase._tag;
      }),
    );
    expect(tag).toBe(phase);
  });

  test("読み込みに失敗しても入力を許す", async () => {
    const tag = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          LoadChallengeState,
          MfaChallengePageMessage.FailedLoadChallengeState({ failure: "Unexpected" }),
        );
        return s.model.phase._tag;
      }),
    );
    expect(tag).toBe("Entering");
  });
});

describe("MFA チャレンジのコードの送信", () => {
  test("全角と空白を詰めたコードを送り、成功で戻り先を application に渡す", async () => {
    const seen = await runScoped(
      Effect.gen(function* () {
        const s = yield* entering;
        s.send(MfaChallengePageMessage.UpdatedCode({ value: "１２ ３４５６" }));
        s.send(MfaChallengePageMessage.SubmittedCode());
        s.expectExact(VerifyCode);
        const args = s.pending.map(({ command }) => command.args);
        s.resolve(
          VerifyCode,
          MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: "https://app.example.com/" }),
        );
        const phase = s.model.phase._tag;
        s.emitted(
          MfaChallengePageEvents.PassedChallenge({ redirectUrl: "https://app.example.com/" }),
        );
        return { args, phase };
      }),
    );
    expect(seen).toEqual({ args: [{ code: "123456", kind: "totp" }], phase: "Leaving" });
  });

  test("空白だけのコードは送らず、確認コードの必須の誤りを示して入力欄へ focus する", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* entering;
        s.send(MfaChallengePageMessage.UpdatedCode({ value: "  " }));
        s.send(MfaChallengePageMessage.SubmittedCode());
        s.expectExact(HtmlCommand.Focus);
        const phase = s.model.phase;
        s.resolve(HtmlCommand.Focus, FOUND);
        return phase;
      }),
    );
    expect(phase).toMatchObject({
      submission: { _tag: "Rejected", message: "確認コードを入力してください。" },
    });
  });

  test("送信中の二重の送信は、もう一度は送らない", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingCode("123456");
        s.keepPending(VerifyCode);
        s.send(MfaChallengePageMessage.SubmittedCode());
        s.expectExact(VerifyCode);
        s.send(MfaChallengePageMessage.ClickedToggleCodeKind());
        const phase = s.model.phase;
        s.resolve(
          VerifyCode,
          MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: "https://app.example.com/" }),
        );
        s.emitted(
          MfaChallengePageEvents.PassedChallenge({ redirectUrl: "https://app.example.com/" }),
        );
        return phase;
      }),
    );
    expect(phase).toMatchObject({ kind: "totp", code: "123456" });
  });

  test("期限切れの失敗では期限切れの案内になる", async () => {
    const tag = await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingCode("123456");
        s.resolve(
          VerifyCode,
          MfaChallengePageMessage.FailedVerifyCode({ failure: "ChallengeExpired" }),
        );
        return s.model.phase._tag;
      }),
    );
    expect(tag).toBe("Expired");
  });

  test.each([
    "InvalidCode",
    "Locked",
    "RateLimited",
  ] as const)("%s の失敗は表の文言を出し、入力を続けられる", async (failure) => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingCode("123456");
        s.resolve(VerifyCode, MfaChallengePageMessage.FailedVerifyCode({ failure }));
        s.resolve(HtmlCommand.Focus, FOUND);
        return s.model.phase;
      }),
    );
    expect(phase).toMatchObject({
      _tag: "Entering",
      submission: { _tag: "Rejected", message: MFA_FAILURE_MESSAGES[failure] },
    });
  });

  test("想定外の失敗は既定の文言を出す", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingCode("123456");
        s.resolve(VerifyCode, MfaChallengePageMessage.FailedVerifyCode({ failure: "Unexpected" }));
        s.resolve(HtmlCommand.Focus, FOUND);
        return s.model.phase;
      }),
    );
    expect(phase).toMatchObject({
      submission: {
        _tag: "Rejected",
        message: "処理に失敗しました。しばらく待ってからもう一度お試しください。",
      },
    });
  });

  test("コードの種類を切り替えると、入力と失敗の文言を消す", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* entering;
        s.send(MfaChallengePageMessage.UpdatedCode({ value: "999999" }));
        s.send(MfaChallengePageMessage.SubmittedCode());
        s.resolve(VerifyCode, MfaChallengePageMessage.FailedVerifyCode({ failure: "InvalidCode" }));
        s.resolve(HtmlCommand.Focus, FOUND);
        s.send(MfaChallengePageMessage.ClickedToggleCodeKind());
        return s.model.phase;
      }),
    );
    expect(phase).toEqual({
      _tag: "Entering",
      kind: "recovery_code",
      code: "",
      submission: { _tag: "Idle" },
    });
  });
});

const KeyedParentMessage = UiSchema.TaggedEnum({
  PassedChallengeMfaChallengePage: { redirectUrl: Schema.String },
});

const gatedChallenge = () => {
  const loadGates: Array<Deferred.Deferred<void>> = [];
  const verifyGates = new Map<string, Deferred.Deferred<void>>();
  const verified: string[] = [];
  const gateOf = (code: string) => {
    const existing = verifyGates.get(code);
    if (existing !== undefined) {
      return existing;
    }
    const created = Deferred.makeUnsafe<void>();
    verifyGates.set(code, created);
    return created;
  };
  const GatedMfaChallengePage = MfaChallengePageNoDeps.pipe(
    Component.provide([
      LoadChallengeState.toLayer(() =>
        Effect.gen(function* () {
          const gate = Deferred.makeUnsafe<void>();
          loadGates.push(gate);
          yield* Deferred.await(gate);
          return MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: true });
        }),
      ),
      VerifyCode.toLayer(({ code }) =>
        Effect.gen(function* () {
          verified.push(code);
          yield* Deferred.await(gateOf(code));
          return MfaChallengePageMessage.SucceededVerifyCode({
            redirectUrl: `https://app.example.com/${code}`,
          });
        }),
      ),
    ]),
  );
  const KeyedParent = Html.component({
    name: "KeyedMfaChallengeParent",
    props: Schema.Struct({ signInHref: RouteHref }),
    model: Schema.Struct({ redirectedTo: Schema.Array(Schema.String) }),
    message: KeyedParentMessage,
  }).make({
    init: () => ({ redirectedTo: [] }),
    update: {
      PassedChallengeMfaChallengePage: ($, { redirectUrl }) =>
        $.evolve({ redirectedTo: (urls) => [...urls, redirectUrl] }),
    },
    view: (h) =>
      GatedMfaChallengePage(h, {
        key: h.props.signInHref,
        props: h.props,
        onEmit: {
          PassedChallenge: ({ redirectUrl }) =>
            KeyedParentMessage.PassedChallengeMfaChallengePage({ redirectUrl }),
        },
      }),
  });
  return {
    KeyedParent,
    loaded: () => loadGates.length,
    finishLoad: (index: number) => {
      const gate = loadGates[index];
      return gate === undefined ? Effect.void : Deferred.succeed(gate, undefined);
    },
    verified,
    finishVerify: (code: string) => Deferred.succeed(gateOf(code), undefined),
  };
};

const FIRST_HREF = routeHref({ href: () => "/auth?service_name=accounts&redirect_url=first" });
const SECOND_HREF = routeHref({ href: () => "/auth?service_name=accounts&redirect_url=second" });

const codeInput = HtmlLocator.label("確認コード");

describe("二重の結果と古い応答", () => {
  test("古い画面の読み込みの結果は、今の画面を変えない", async () => {
    const challenge = gatedChallenge();
    const seen = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(challenge.KeyedParent, { signInHref: FIRST_HREF });
        play.root.setProps({ signInHref: SECOND_HREF });
        yield* play.expect(HtmlLocator.role("status")).toExist();
        const loadedBeforeLateResult = challenge.loaded();
        yield* challenge.finishLoad(0);
        yield* play.expect(HtmlLocator.role("status")).toExist();
        yield* play.expect(codeInput).toBeAbsent();
        yield* challenge.finishLoad(1);
        yield* play.expect(codeInput).toExist();
        return { loadedBeforeLateResult };
      }),
    );
    expect(seen).toEqual({ loadedBeforeLateResult: 2 });
  });

  test("古い画面の送信の成功は、戻り先へ移さない", async () => {
    const challenge = gatedChallenge();
    const seen = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(challenge.KeyedParent, { signInHref: FIRST_HREF });
        yield* challenge.finishLoad(0);
        yield* play.type(codeInput, "123456");
        yield* play.submit(codeInput);
        play.root.setProps({ signInHref: SECOND_HREF });
        yield* play.expect(HtmlLocator.role("status")).toExist();
        yield* challenge.finishLoad(1);
        yield* play.expect(codeInput).toExist();
        yield* challenge.finishVerify("123456");
        yield* play.expect(codeInput).toHaveAttributes(ENABLED);
        const redirectedAfterLateResult = play.root.model()?.redirectedTo;
        yield* play.type(codeInput, "654321");
        yield* play.submit(codeInput);
        yield* challenge.finishVerify("654321");
        yield* play.expect(HtmlLocator.role("status")).toExist();
        return {
          verified: [...challenge.verified],
          redirectedAfterLateResult,
          redirectedAfterCurrentResult: play.root.model()?.redirectedTo,
        };
      }),
    );
    expect(seen).toEqual({
      verified: ["123456", "654321"],
      redirectedAfterLateResult: [],
      redirectedAfterCurrentResult: ["https://app.example.com/654321"],
    });
  });

  test("成功が二重に届いても、戻り先へ移るのは 1 回だけ", async () => {
    const emittedAfterSecond = await runScoped(
      Effect.gen(function* () {
        const s = yield* submittingCode("123456");
        s.resolve(
          VerifyCode,
          MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: "https://app.example.com/" }),
        );
        s.emitted(
          MfaChallengePageEvents.PassedChallenge({ redirectUrl: "https://app.example.com/" }),
        );
        s.send(
          MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: "https://app.example.com/" }),
        );
        return s.current.emitted;
      }),
    );
    expect(emittedAfterSecond).toEqual([]);
  });
});
