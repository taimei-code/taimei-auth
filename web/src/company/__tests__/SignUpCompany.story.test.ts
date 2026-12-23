import { describe, expect, test } from "bun:test";
import { Deferred, Effect, Layer, Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Story } from "effect/ui/testing";

import { ENABLED } from "../../shared/__tests__/enabled";
import { SIGN_OUT_FAILED } from "../../auth/sign-out";
import { runOnTestHost, runScoped } from "../../shared/__tests__/effect-ui-runners";
import { Submission } from "../../shared/submission";
import {
  CheckSession,
  CreateCompany,
  LoadMemberships,
  SignOutOfSignup,
  SignUpCompanyPageEvents,
  SignUpCompanyPageMessage,
  SignUpCompanyPageNoDeps,
} from "../pages/SignUpCompany";

const REDIRECT_URL = "https://app.taimei-code.com/dashboard";

const opened = () => Story.make(SignUpCompanyPageNoDeps, { redirectUrl: REDIRECT_URL });

type EditingFields = Readonly<{
  name?: string;
  creation?: Submission;
  signOut?: Submission;
}>;

const editingPhaseWith = ({
  name = "",
  creation = Submission.Idle(),
  signOut = Submission.Idle(),
}: EditingFields) =>
  ({
    phase: {
      _tag: "Editing",
      name,
      orgCode: "PERSONAL",
      creation,
      signOut,
      showsRequiredErrors: false,
    },
  }) as const;

const checking = () => ({ phase: { _tag: "Checking" } }) as const;

const editing = (name = "") => editingPhaseWith({ name });

const creating = (name: string) => editingPhaseWith({ name, creation: Submission.Submitting() });

const signingOut = () => editingPhaseWith({ signOut: Submission.Submitting() });

describe("事業所の登録を開く前の確認", () => {
  test("開くと session を確かめに行く", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.expectExact(CheckSession);
        s.resolve(CheckSession, SignUpCompanyPageMessage.FailedCheckSession());
      }),
    );
  });

  test("session が無ければ、事業状態を読まずにログインを求める", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          CheckSession,
          SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn: false }),
        );
        s.expectNone();
        s.emitted(SignUpCompanyPageEvents.RequiredSignIn());
      }),
    );
  });

  test("session の確認に失敗したら、form を出す", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(CheckSession, SignUpCompanyPageMessage.FailedCheckSession());
        return s.model.phase._tag;
      }),
    );
    expect(phase).toBe("Editing");
  });

  test("session があり所属が 1 件以上なら、戻り先へ移る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          CheckSession,
          SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn: true }),
        );
        s.resolve(
          LoadMemberships,
          SignUpCompanyPageMessage.SucceededLoadMemberships({ isCompanyMember: true }),
        );
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
      }),
    );
  });

  test("所属が 0 件なら form を出す", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.resolve(
          CheckSession,
          SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn: true }),
        );
        s.resolve(
          LoadMemberships,
          SignUpCompanyPageMessage.SucceededLoadMemberships({ isCompanyMember: false }),
        );
        return { phase: s.model.phase._tag, emitted: s.current.emitted };
      }),
    );
    expect(shown).toEqual({ phase: "Editing", emitted: [] });
  });

  test("事業状態の取得が Unauthorized ならログインを求め、通信の失敗なら form を出す", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const unauthorized = yield* opened();
        unauthorized.given(checking());
        unauthorized.send(
          SignUpCompanyPageMessage.FailedLoadMemberships({ failure: "Unauthorized" }),
        );
        unauthorized.emitted(SignUpCompanyPageEvents.RequiredSignIn());
        const unexpected = yield* opened();
        unexpected.given(checking());
        unexpected.send(SignUpCompanyPageMessage.FailedLoadMemberships({ failure: "Unexpected" }));
        return unexpected.model.phase._tag;
      }),
    );
    expect(phase).toBe("Editing");
  });

  test("form を出した後に届いた確認の結果は捨てる", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing());
        s.send(SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn: false }));
        return { phase: s.model.phase._tag, emitted: s.current.emitted };
      }),
    );
    expect(shown).toEqual({ phase: "Editing", emitted: [] });
  });
});

describe("事業所の作成", () => {
  test("事業所名の前後の空白を除いて作成し、成功で戻り先へ移る", async () => {
    const issued = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("  株式会社サンプル  "));
        s.send(SignUpCompanyPageMessage.SelectedOrgCode({ orgCode: "CORPORATE" }));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm()).expectExact(CreateCompany);
        const args = s.pending.map(({ command }) => command.args);
        s.resolve(CreateCompany, SignUpCompanyPageMessage.SucceededCreateCompany());
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
        return args;
      }),
    );
    expect(issued).toEqual([{ name: "株式会社サンプル", orgCode: "CORPORATE" }]);
  });

  test("空白だけの事業所名では作成せず、事業所名の欄に誤りを示して focus する", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("   "));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm()).expectExact(HtmlCommand.Focus);
        const showsRequiredErrors =
          s.model.phase._tag === "Editing" && s.model.phase.showsRequiredErrors;
        s.resolve(HtmlCommand.Focus, { found: true });
        return showsRequiredErrors;
      }),
    );
    expect(shown).toBe(true);
  });

  test("作成中の二重の送信では、もう一度は送らない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(creating("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm()).expectNone();
      }),
    );
  });

  test("作成中は事業所名と事業形態を変えられない", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(creating("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.UpdatedName({ value: "別の名前" }));
        s.send(SignUpCompanyPageMessage.SelectedOrgCode({ orgCode: "CORPORATE" }));
        return s.model.phase;
      }),
    );
    expect(phase).toMatchObject({ name: "株式会社サンプル", orgCode: "PERSONAL" });
  });

  test("別のタブで作成済み (AlreadyExists) なら、失敗を出さずに戻り先へ移る", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        s.resolve(
          CreateCompany,
          SignUpCompanyPageMessage.FailedCreateCompany({ failure: "AlreadyExists" }),
        );
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
      }),
    );
  });

  test("作成が Unauthorized ならログインを求める", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        s.resolve(
          CreateCompany,
          SignUpCompanyPageMessage.FailedCreateCompany({ failure: "Unauthorized" }),
        );
        s.emitted(SignUpCompanyPageEvents.RequiredSignIn());
      }),
    );
  });

  test("作成のほかの失敗では固定の文言を出し、もう一度送れる", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        s.resolve(
          CreateCompany,
          SignUpCompanyPageMessage.FailedCreateCompany({ failure: "Unexpected" }),
        );
        const rejected = { phase: s.model.phase, emitted: s.current.emitted };
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        s.resolve(CreateCompany, SignUpCompanyPageMessage.SucceededCreateCompany());
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
        return rejected;
      }),
    );
    expect(shown.phase).toMatchObject({
      creation: { _tag: "Rejected", message: "事業所登録に失敗しました" },
    });
    expect(shown.emitted).toEqual([]);
  });
});

describe("別のアカウントでログインする", () => {
  test("作成に失敗した後にログアウトにも失敗すると、新しいログアウトの失敗の文言を出す", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(
          editingPhaseWith({
            name: "株式会社サンプル",
            creation: Submission.Rejected({ message: "事業所登録に失敗しました" }),
          }),
        );
        s.send(SignUpCompanyPageMessage.ClickedSignOut());
        s.resolve(SignOutOfSignup, SignUpCompanyPageMessage.FailedSignOut());
        return s.model.phase;
      }),
    );
    expect(phase).toMatchObject({
      creation: { _tag: "Idle" },
      signOut: { _tag: "Rejected", message: SIGN_OUT_FAILED },
    });
  });

  test("ログアウト中に作成を送っても、ログアウトの二重の click を止める印を消さない", async () => {
    const phase = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editingPhaseWith({ name: "株式会社サンプル", signOut: Submission.Submitting() }));
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        const during = s.model.phase;
        s.resolve(CreateCompany, SignUpCompanyPageMessage.SucceededCreateCompany());
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
        s.send(SignUpCompanyPageMessage.ClickedSignOut()).expectNone();
        return during;
      }),
    );
    expect(phase).toMatchObject({ signOut: { _tag: "Submitting" } });
  });

  test("ログアウトに成功すると、ログアウトしたことを application に渡す", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing());
        s.send(SignUpCompanyPageMessage.ClickedSignOut());
        s.resolve(SignOutOfSignup, SignUpCompanyPageMessage.SucceededSignOut());
        s.emitted(SignUpCompanyPageEvents.SignedOut());
      }),
    );
  });

  test("ログアウト中の二重の click では、もう一度は送らない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(signingOut());
        s.send(SignUpCompanyPageMessage.ClickedSignOut()).expectNone();
      }),
    );
  });

  test("ログアウトに失敗すると失敗の文言を出して留まり、作成を送るとその文言を消す", async () => {
    const shown = await runScoped(
      Effect.gen(function* () {
        const s = yield* opened();
        s.given(editing("株式会社サンプル"));
        s.send(SignUpCompanyPageMessage.ClickedSignOut());
        s.resolve(SignOutOfSignup, SignUpCompanyPageMessage.FailedSignOut());
        const failed = { phase: s.model.phase, emitted: s.current.emitted };
        s.send(SignUpCompanyPageMessage.SubmittedCompanyForm());
        const submitted = s.model.phase;
        s.resolve(CreateCompany, SignUpCompanyPageMessage.SucceededCreateCompany());
        s.emitted(
          SignUpCompanyPageEvents.ConfirmedCompanyMembership({ redirectUrl: REDIRECT_URL }),
        );
        return { failed, submitted };
      }),
    );
    expect(shown.failed.phase).toMatchObject({
      signOut: { _tag: "Rejected", message: SIGN_OUT_FAILED },
    });
    expect(shown.failed.emitted).toEqual([]);
    expect(shown.submitted).toMatchObject({ signOut: { _tag: "Idle" } });
  });
});

const KeyedParentMessage = UiSchema.TaggedEnum({
  ConfirmedCompanyMembershipSignUpCompanyPage: { redirectUrl: Schema.String },
  RequiredSignInSignUpCompanyPage: {},
  SignedOutSignUpCompanyPage: {},
});

const gatedRequests = (answers: { readonly session: typeof SignUpCompanyPageMessage.Type }) => {
  const gates = new Map<number, Deferred.Deferred<void>>();
  const gateOf = (index: number) => {
    const existing = gates.get(index);
    if (existing !== undefined) {
      return existing;
    }
    const created = Deferred.makeUnsafe<void>();
    gates.set(index, created);
    return created;
  };
  const checks: number[] = [];
  const creations: number[] = [];
  const GatedSignUpCompanyPage = SignUpCompanyPageNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        CheckSession.toLayer(() =>
          Effect.gen(function* () {
            const index = checks.length;
            checks.push(index);
            yield* Deferred.await(gateOf(index));
            return answers.session;
          }),
        ),
        CreateCompany.toLayer(() =>
          Effect.gen(function* () {
            const index = creations.length;
            creations.push(index);
            yield* Deferred.await(gateOf(1000 + index));
            return SignUpCompanyPageMessage.SucceededCreateCompany();
          }),
        ),
        LoadMemberships.toLayer(() => Effect.never),
        SignOutOfSignup.toLayer(() => Effect.never),
      ),
    ),
  );
  const KeyedParent = Html.component({
    name: "KeyedSignUpCompanyParent",
    props: Schema.Struct({ redirectUrl: Schema.String }),
    model: Schema.Struct({
      confirmedFor: Schema.Array(Schema.String),
      requiredSignIn: Schema.Int,
    }),
    message: KeyedParentMessage,
  }).make({
    init: () => ({ confirmedFor: [], requiredSignIn: 0 }),
    update: {
      ConfirmedCompanyMembershipSignUpCompanyPage: ($, { redirectUrl }) =>
        $.evolve({ confirmedFor: (urls) => [...urls, redirectUrl] }),
      RequiredSignInSignUpCompanyPage: ($) => $.evolve({ requiredSignIn: (count) => count + 1 }),
      SignedOutSignUpCompanyPage: ($) => $.model,
    },
    view: (h) =>
      GatedSignUpCompanyPage(h, {
        key: h.props.redirectUrl,
        props: h.props,
        onEmit: {
          ConfirmedCompanyMembership: ({ redirectUrl }) =>
            KeyedParentMessage.ConfirmedCompanyMembershipSignUpCompanyPage({ redirectUrl }),
          RequiredSignIn: () => KeyedParentMessage.RequiredSignInSignUpCompanyPage(),
          SignedOut: () => KeyedParentMessage.SignedOutSignUpCompanyPage(),
        },
      }),
  });
  return {
    KeyedParent,
    checks,
    creations,
    finishCheck: (index: number) => Deferred.succeed(gateOf(index), undefined),
    finishCreation: (index: number) => Deferred.succeed(gateOf(1000 + index), undefined),
  };
};

const nameInput = HtmlLocator.label("事業所名");
const companyForm = HtmlLocator.role("form", { name: "事業所登録フォーム" });

describe("二重の結果と古い応答", () => {
  test("古い画面の確認の結果は、今の画面を変えない", async () => {
    const { KeyedParent, checks, finishCheck } = gatedRequests({
      session: SignUpCompanyPageMessage.SucceededCheckSession({ isSignedIn: false }),
    });
    const seen = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(KeyedParent, {
          redirectUrl: "https://app.taimei-code.com/a",
        });
        play.root.setProps({ redirectUrl: "https://app.taimei-code.com/b" });
        yield* play.expect(HtmlLocator.role("status")).toExist();
        const startedBeforeLateResult = checks.length;
        yield* finishCheck(0);
        yield* play.expect(HtmlLocator.role("status")).toExist();
        const requiredSignInAfterLateResult = play.root.model()?.requiredSignIn;
        yield* finishCheck(1);
        yield* play.expect(HtmlLocator.role("status")).toExist();
        return {
          startedBeforeLateResult,
          requiredSignInAfterLateResult,
          requiredSignInAfterCurrentResult: play.root.model()?.requiredSignIn,
        };
      }),
    );
    expect(seen).toEqual({
      startedBeforeLateResult: 2,
      requiredSignInAfterLateResult: 0,
      requiredSignInAfterCurrentResult: 1,
    });
  });

  test("古い画面の作成の結果は、今の画面を変えない", async () => {
    const { KeyedParent, creations, finishCheck, finishCreation } = gatedRequests({
      session: SignUpCompanyPageMessage.FailedCheckSession(),
    });
    const seen = await runOnTestHost(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(KeyedParent, {
          redirectUrl: "https://app.taimei-code.com/a",
        });
        yield* finishCheck(0);
        yield* play.type(nameInput, "株式会社サンプル");
        yield* play.submit(companyForm);
        const createdBeforeLeaving = creations.length;
        play.root.setProps({ redirectUrl: "https://app.taimei-code.com/b" });
        yield* finishCheck(1);
        yield* play.type(nameInput, "株式会社サンプル");
        yield* finishCreation(0);
        yield* play.expect(nameInput).toHaveAttributes(ENABLED);
        const confirmedAfterLateResult = play.root.model()?.confirmedFor;
        yield* play.submit(companyForm);
        yield* finishCreation(1);
        yield* play.expect(nameInput).toBeDisabled();
        return {
          createdBeforeLeaving,
          confirmedAfterLateResult,
          confirmedAfterCurrentResult: play.root.model()?.confirmedFor,
        };
      }),
    );
    expect(seen).toEqual({
      createdBeforeLeaving: 1,
      confirmedAfterLateResult: [],
      confirmedAfterCurrentResult: ["https://app.taimei-code.com/b"],
    });
  });
});
