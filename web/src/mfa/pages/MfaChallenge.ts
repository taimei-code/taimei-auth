import { Effect, Layer, Schema } from "effect";
import { Command, Component, UiSchema, UiStruct, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ShieldCheck } from "lucide";

import { authPageCardView } from "../../auth/auth-page-card-view";
import { focusField } from "../../shared/focus-field";
import { requiredErrorText } from "../../shared/required-field";
import { RouteHref } from "../../shared/route-href";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  withoutRejection,
} from "../../shared/submission";
import { buttonView } from "../../shared/ui/button-view";
import { formView } from "../../shared/ui/form-view";
import { loadingStatusView } from "../../shared/ui/icon-view";
import { inputView } from "../../shared/ui/input-view";
import { routeLinkView } from "../../shared/ui/route-link-view";
import {
  MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
  MFA_CODE_TEXTS,
  MfaCodeKindSchema,
  normalizeMfaCode,
  otherMfaCodeKind,
} from "../mfa-code";
import { mfaFailureText } from "../mfa-failure-messages";

const VerifyFailure = contractFailure(["ChallengeExpired", "InvalidCode", "Locked", "RateLimited"]);

const Phase = UiSchema.TaggedEnum({
  Observing: {},
  Entering: { kind: MfaCodeKindSchema, code: Schema.String, submission: Submission },
  Expired: {},
  Leaving: {},
});

type Entering = typeof Phase.cases.Entering.Type;

const Model = Schema.Struct({ phase: Phase });

type Model = typeof Model.Type;

export const MfaChallengePageMessage = UiSchema.TaggedEnum({
  SucceededLoadChallengeState: { isPending: Schema.Boolean },
  FailedLoadChallengeState: { failure: UndistinguishedFailure },
  UpdatedCode: { value: Schema.String },
  ClickedToggleCodeKind: {},
  SubmittedCode: {},
  SucceededVerifyCode: { redirectUrl: Schema.String },
  FailedVerifyCode: { failure: VerifyFailure },
});

type Message = typeof MfaChallengePageMessage.Type;

export const MfaChallengePageEvents = UiSchema.TaggedEnum({
  PassedChallenge: { redirectUrl: Schema.String },
});

const CODE_INPUT_ID = "mfa-challenge-code";

const NEEDS_CHALLENGE_DESCRIPTION = "ログインを完了するには、追加の確認が必要です";

export class LoadChallengeState extends Command.Service<LoadChallengeState>()(
  "mfa/LoadChallengeState",
  { success: MfaChallengePageMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        Effect.gen(function* () {
          const { pending } = yield* client.mfaChallenge.state();
          return MfaChallengePageMessage.SucceededLoadChallengeState({ isPending: pending });
        }).pipe(
          messageOnFailure({
            failure: UndistinguishedFailure,
            asUnexpected: ["RateLimited"],
            toMessage: (failure) => MfaChallengePageMessage.FailedLoadChallengeState({ failure }),
          }),
        );
    }),
  );
}

export class VerifyCode extends Command.Service<VerifyCode>()("mfa/VerifyCode", {
  args: { code: Schema.String, kind: MfaCodeKindSchema },
  success: MfaChallengePageMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ code, kind }) =>
        Effect.gen(function* () {
          const { redirect_url } = yield* client.mfaChallenge.verify({ payload: { code, kind } });
          return MfaChallengePageMessage.SucceededVerifyCode({ redirectUrl: redirect_url });
        }).pipe(
          messageOnFailure({
            failure: VerifyFailure,
            asUnexpected: [],
            toMessage: (failure) => MfaChallengePageMessage.FailedVerifyCode({ failure }),
          }),
        );
    }),
  );
}

const focusChallengeCode = focusField(CODE_INPUT_ID);

const startEntering = (): typeof Phase.Type =>
  Phase.Entering({ kind: "totp", code: "", submission: Submission.Idle() });

const whenEntering = <Next>(model: Model, next: (entering: Entering) => Next): Next | Model =>
  Phase.guards.Entering(model.phase) ? next(model.phase) : model;

const whileEditable = <Next>(model: Model, next: (entering: Entering) => Next): Next | Model =>
  whenEntering(model, (entering) => (isSubmitting(entering.submission) ? model : next(entering)));

const whileObserving = <Next>(model: Model, next: () => Next): Next | Model =>
  Phase.guards.Observing(model.phase) ? next() : model;

const expiredView = (h: Html.H<Message>, signInHref: RouteHref): View.Children<Message, never> => [
  h.p
    .class("text-sm text-muted-foreground")
    .children("セッションの有効期限が切れました。お手数ですが、もう一度ログインしてください。"),
  routeLinkView(h, { label: "ログイン画面へ", href: signInHref, look: "button" }),
];

const enteringView = (
  h: Html.H<Message>,
  entering: Entering,
  signInHref: RouteHref,
): View.Children<Message, never> => {
  const texts = MFA_CODE_TEXTS[entering.kind];
  return [
    formView(h, {
      onSubmit: MfaChallengePageMessage.SubmittedCode(),
      layout: "space-y-3",
      children: [
        inputView(h, {
          id: CODE_INPUT_ID,
          label: texts.label,
          type: "text",
          value: entering.code,
          onInput: (value) => MfaChallengePageMessage.UpdatedCode({ value }),
          submission: entering.submission,
          placeholder: texts.placeholder,
          autocomplete: "one-time-code",
          inputMode: texts.inputMode,
          maxLength: MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
          isAutoCorrectionOff: true,
          hint: texts.hint,
          maybeErrorMessage: maybeRejectedMessage(entering.submission),
          enterKeyHint: "go",
        }),
        buttonView(h, {
          label: "ログインを続ける",
          type: "submit",
          look: "primary",
          submission: entering.submission,
          isBlocked: false,
          icon: ShieldCheck,
        }),
      ],
    }),
    h.div.class("text-center").children(
      buttonView(h, {
        label: texts.toggleLabel,
        type: "button",
        look: "subtleLink",
        submission: Submission.Idle(),
        isBlocked: isSubmitting(entering.submission),
        onClick: MfaChallengePageMessage.ClickedToggleCodeKind(),
      }),
    ),
    h.p
      .class("text-center text-sm text-muted-foreground")
      .children(
        "認証アプリもリカバリーコードも使えない場合は ",
        routeLinkView(h, { label: "ログインをやり直す", href: signInHref, look: "text" }),
      ),
  ];
};

export const MfaChallengePageNoDeps = Html.component({
  name: "MfaChallengePage",
  props: Schema.Struct({ signInHref: RouteHref }),
  model: Model,
  message: MfaChallengePageMessage,
  events: MfaChallengePageEvents,
}).make({
  init: ($) => $.set({ phase: Phase.Observing() }).run(LoadChallengeState.make()),
  update: {
    SucceededLoadChallengeState: ($, { isPending }) =>
      whileObserving($.model, () =>
        $.evolve({ phase: isPending ? startEntering() : Phase.Expired() }),
      ),
    FailedLoadChallengeState: ($) =>
      whileObserving($.model, () => $.evolve({ phase: startEntering() })),
    UpdatedCode: ($, { value }) =>
      whileEditable($.model, (entering) =>
        $.evolve({
          phase: UiStruct.evolve(entering, { code: value, submission: withoutRejection }),
        }),
      ),
    ClickedToggleCodeKind: ($) =>
      whileEditable($.model, (entering) =>
        $.evolve({
          phase: Phase.Entering({
            kind: otherMfaCodeKind(entering.kind),
            code: "",
            submission: Submission.Idle(),
          }),
        }),
      ),
    SubmittedCode: ($) =>
      whileEditable($.model, (entering) => {
        const code = normalizeMfaCode(entering.code, entering.kind);
        return code === ""
          ? $.evolve({
              phase: UiStruct.evolve(entering, {
                submission: Submission.Rejected({
                  message: requiredErrorText(MFA_CODE_TEXTS[entering.kind].label),
                }),
              }),
            }).run(focusChallengeCode)
          : $.evolve({
              phase: UiStruct.evolve(entering, { submission: Submission.Submitting() }),
            }).run(VerifyCode.make({ code, kind: entering.kind }));
      }),
    SucceededVerifyCode: ($, { redirectUrl }) =>
      whenEntering($.model, () =>
        $.evolve({ phase: Phase.Leaving() }).emit(
          MfaChallengePageEvents.PassedChallenge({ redirectUrl }),
        ),
      ),
    FailedVerifyCode: ($, { failure }) =>
      whenEntering($.model, (entering) =>
        failure === "ChallengeExpired"
          ? $.evolve({ phase: Phase.Expired() })
          : $.evolve({
              phase: UiStruct.evolve(entering, {
                submission: Submission.Rejected({ message: mfaFailureText(failure) }),
              }),
            }).run(focusChallengeCode),
      ),
  },
  view: (h, model) =>
    authPageCardView(h, {
      title: "多要素認証 (MFA)",
      description: Phase.guards.Expired(model.phase)
        ? "ログインをやり直してください"
        : NEEDS_CHALLENGE_DESCRIPTION,
      width: "sm",
      content: Phase.match(model.phase, {
        Observing: () => [loadingStatusView(h, "読み込み中…")],
        Entering: (entering) => enteringView(h, entering, h.props.signInHref),
        Expired: () => expiredView(h, h.props.signInHref),
        Leaving: () => [loadingStatusView(h, "ログインを完了しています…")],
      }),
    }),
});

export const MfaChallengePage = MfaChallengePageNoDeps.pipe(
  Component.provide(Layer.mergeAll(LoadChallengeState.layer, VerifyCode.layer)),
);
