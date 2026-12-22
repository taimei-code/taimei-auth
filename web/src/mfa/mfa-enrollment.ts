import { Effect, Layer, Option, Redacted, Schema, String } from "effect";
import { Command, Component, UiSchema, UiStruct, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { ShieldCheck } from "lucide";

import { focusField } from "../shared/focus-field";
import { requiredErrorText } from "../shared/required-field";
import { contractFailure, messageOnFailure } from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import {
  isSubmitting,
  maybeRejectedMessage,
  Submission,
  withoutRejection,
} from "../shared/submission";
import { alertTextView } from "../shared/ui/alert-text-view";
import { buttonView } from "../shared/ui/button-view";
import { dialogFooterView, dialogView } from "../shared/ui/dialog-view";
import { formView } from "../shared/ui/form-view";
import { dialogLoadingStatusView, spinnerView } from "../shared/ui/icon-view";
import { inputView } from "../shared/ui/input-view";
import { CopyResult } from "./copy-result";
import { MFA_CODE_PASTE_TOLERANT_MAX_LENGTH, MFA_CODE_TEXTS, normalizeMfaCode } from "./mfa-code";
import { mfaFailureText } from "./mfa-failure-messages";

const RecoveryCodes = Schema.Redacted(Schema.Array(Schema.String));

const Enrollment = Schema.Struct({
  enrollmentId: Schema.String,
  totpUri: Schema.Redacted(Schema.String),
  recoveryCodes: RecoveryCodes,
});
type Enrollment = typeof Enrollment.Type;

const Step = UiSchema.TaggedEnum({
  Starting: {},
  Scan: { enrollment: Enrollment },
  Verify: { enrollment: Enrollment, code: Schema.String, submission: Submission },
  RecoveryCodes: { recoveryCodes: RecoveryCodes },
  Failed: { message: Schema.String },
});
type Scan = typeof Step.cases.Scan.Type;
type Verify = typeof Step.cases.Verify.Type;

const QrCode = UiSchema.TaggedEnum({
  Drawing: {},
  Drawn: { dataUrl: Schema.Redacted(Schema.String) },
  Unavailable: {},
});
type QrCode = typeof QrCode.Type;

const MfaEnrollmentModel = Schema.Struct({
  isOpen: Schema.Boolean,
  step: Step,
  maybeResumableEnrollment: Schema.Option(Enrollment),
  qrCode: QrCode,
});
type MfaEnrollmentModel = typeof MfaEnrollmentModel.Type;

const EnrollFailure = contractFailure([
  "AlreadyEnabled",
  "EnrollmentChanged",
  "RateLimited",
  "Unauthorized",
  "ReauthenticationRequired",
]);

const ActivateFailure = contractFailure([
  "InvalidCode",
  "Locked",
  "EnrollmentChanged",
  "AlreadyEnabled",
  "MfaNotFound",
  "RateLimited",
  "Unauthorized",
  "ReauthenticationRequired",
]);

export const MfaEnrollmentMessage = UiSchema.TaggedEnum({
  ClickedEnable: {},
  RequestedClose: {},
  SettledClose: {},
  SucceededEnrollMfa: { enrollment: Enrollment },
  FailedEnrollMfa: { failure: EnrollFailure },
  SucceededDrawQrCode: { enrollmentId: Schema.String, dataUrl: Schema.Redacted(Schema.String) },
  FailedDrawQrCode: { enrollmentId: Schema.String },
  ClickedNext: {},
  ClickedBack: {},
  UpdatedCode: { value: Schema.String },
  SubmittedCode: {},
  SucceededActivateMfa: {},
  FailedActivateMfa: { failure: ActivateFailure },
});
type MfaEnrollmentMessage = typeof MfaEnrollmentMessage.Type;

export const MfaEnrollmentEvents = UiSchema.TaggedEnum({
  ClosedAfterEnabling: {},
  RequiredSignIn: {},
  RequiredReauthentication: {},
});

const LEAVING_EVENTS = {
  Unauthorized: MfaEnrollmentEvents.RequiredSignIn(),
  ReauthenticationRequired: MfaEnrollmentEvents.RequiredReauthentication(),
} as const;

const isLeavingFailure = (failure: string): failure is keyof typeof LEAVING_EVENTS =>
  Object.hasOwn(LEAVING_EVENTS, failure);

const QR_CODE_WIDTH = 192;

const TOTP_TEXTS = MFA_CODE_TEXTS.totp;

const CODE_INPUT_ID = "mfa-enroll-code";

const focusEnrollmentCode = focusField(CODE_INPUT_ID);

export class EnrollMfa extends Command.Service<EnrollMfa>()("mfa/EnrollMfa", {
  success: MfaEnrollmentMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        client.mfa.enroll().pipe(
          Effect.uninterruptible,
          Effect.map((enrollment) =>
            MfaEnrollmentMessage.SucceededEnrollMfa({
              enrollment: {
                enrollmentId: enrollment.enrollment_id,
                totpUri: Redacted.make(enrollment.totp_uri),
                recoveryCodes: Redacted.make(enrollment.recovery_codes),
              },
            }),
          ),
          messageOnFailure({
            failure: EnrollFailure,
            asUnexpected: [],
            toMessage: (failure) => MfaEnrollmentMessage.FailedEnrollMfa({ failure }),
          }),
        );
    }),
  );
}

export class ActivateMfa extends Command.Service<ActivateMfa>()("mfa/ActivateMfa", {
  args: { code: Schema.String, enrollmentId: Schema.String },
  success: MfaEnrollmentMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ code, enrollmentId }) =>
        client.mfa.activate({ payload: { code, enrollment_id: enrollmentId } }).pipe(
          Effect.uninterruptible,
          Effect.as(MfaEnrollmentMessage.SucceededActivateMfa()),
          messageOnFailure({
            failure: ActivateFailure,
            asUnexpected: [],
            toMessage: (failure) => MfaEnrollmentMessage.FailedActivateMfa({ failure }),
          }),
        );
    }),
  );
}

export class DrawQrCode extends Command.Service<DrawQrCode>()("mfa/DrawQrCode", {
  args: { enrollmentId: Schema.String, totpUri: Schema.Redacted(Schema.String) },
  success: MfaEnrollmentMessage,
}) {
  static readonly layer = this.toLayer(({ enrollmentId, totpUri }) =>
    Effect.tryPromise(() =>
      import("qrcode").then(({ toDataURL }) =>
        toDataURL(Redacted.value(totpUri), { width: QR_CODE_WIDTH, margin: 1 }),
      ),
    ).pipe(
      Effect.map((dataUrl) =>
        MfaEnrollmentMessage.SucceededDrawQrCode({
          enrollmentId,
          dataUrl: Redacted.make(dataUrl),
        }),
      ),
      Effect.catchTag("UnknownError", () =>
        Effect.succeed(MfaEnrollmentMessage.FailedDrawQrCode({ enrollmentId })),
      ),
    ),
  );
}

const isClosingBlocked = ({ step }: MfaEnrollmentModel): boolean =>
  Step.guards.Starting(step) || (Step.guards.Verify(step) && isSubmitting(step.submission));

const whileStarting = <Next>(
  model: MfaEnrollmentModel,
  next: () => Next,
): Next | MfaEnrollmentModel => (model.isOpen && Step.guards.Starting(model.step) ? next() : model);

const whileScanning = <Next>(
  model: MfaEnrollmentModel,
  next: (scan: Scan) => Next,
): Next | MfaEnrollmentModel =>
  model.isOpen && Step.guards.Scan(model.step) ? next(model.step) : model;

const whileVerifying = <Next>(
  model: MfaEnrollmentModel,
  submitting: boolean,
  next: (verify: Verify) => Next,
): Next | MfaEnrollmentModel =>
  model.isOpen &&
  Step.guards.Verify(model.step) &&
  isSubmitting(model.step.submission) === submitting
    ? next(model.step)
    : model;

const forResumable = <Next>(
  model: MfaEnrollmentModel,
  enrollmentId: string,
  next: () => Next,
): Next | MfaEnrollmentModel =>
  Option.exists(
    model.maybeResumableEnrollment,
    (enrollment) => enrollment.enrollmentId === enrollmentId,
  )
    ? next()
    : model;

const rejected = (verify: Verify, message: string) =>
  UiStruct.evolve(verify, { submission: Submission.Rejected({ message }) });

const readTotpSecret = (totpUri: Redacted.Redacted<string>): Option.Option<string> => {
  const uri = Redacted.value(totpUri);
  return URL.canParse(uri)
    ? Option.fromNullishOr(new URL(uri).searchParams.get("secret"))
    : Option.none();
};

const copyResultView = (
  h: Html.H<MfaEnrollmentMessage>,
  text: string,
  label: string,
): View.Node<MfaEnrollmentMessage> =>
  CopyResult(h, { props: { text: Redacted.make(text), label } });

const qrCodeView = (
  h: Html.H<MfaEnrollmentMessage>,
  qrCode: QrCode,
): View.Element<MfaEnrollmentMessage> =>
  QrCode.match(qrCode, {
    Drawing: () =>
      View.build(
        h.div.class("flex h-48 items-center justify-center text-muted-foreground [&_svg]:size-5"),
        [spinnerView(h)],
      ),
    Drawn: ({ dataUrl }) =>
      View.build(
        h.img
          .attrs({
            src: Redacted.value(dataUrl),
            width: `${QR_CODE_WIDTH}`,
            height: `${QR_CODE_WIDTH}`,
            alt: "認証アプリで読み取る QR コード",
          })
          .class("mx-auto rounded-md border border-border bg-white p-2"),
        [],
      ),
    Unavailable: () =>
      View.build(h.p.class("text-sm text-muted-foreground"), [
        "QR コードを表示できませんでした。下の secret を認証アプリに手入力してください。",
      ]),
  });

const scanView = (
  h: Html.H<MfaEnrollmentMessage>,
  enrollment: Enrollment,
  qrCode: QrCode,
): View.Element<MfaEnrollmentMessage> => {
  const maybeSecret = readTotpSecret(enrollment.totpUri);
  return View.build(h.div.class("space-y-4"), [
    qrCodeView(h, qrCode),
    View.build(h.div.class("space-y-2"), [
      h.p
        .class("text-sm text-muted-foreground")
        .children(
          "認証アプリで QR コードを読み取ってください。読み取れない場合は、次の secret を手入力します。",
        ),
      h.p
        .class("break-all rounded-md bg-muted px-3 py-2 font-mono text-sm")
        .attr("translate", "no")
        .children(Option.getOrElse(maybeSecret, () => "—")),
      Option.match(maybeSecret, {
        onNone: () => undefined,
        onSome: (secret) => copyResultView(h, secret, "secret をコピー"),
      }),
    ]),
    dialogFooterView(h, [
      buttonView(h, {
        label: "次へ",
        type: "button",
        look: "primaryInline",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: MfaEnrollmentMessage.ClickedNext(),
      }),
    ]),
  ]);
};

const verifyView = (
  h: Html.H<MfaEnrollmentMessage>,
  { code, submission }: Verify,
): View.Element<MfaEnrollmentMessage> =>
  formView(h, {
    onSubmit: MfaEnrollmentMessage.SubmittedCode(),
    layout: "space-y-4",
    children: [
      inputView(h, {
        id: CODE_INPUT_ID,
        label: TOTP_TEXTS.label,
        type: "text",
        value: code,
        onInput: (value) => MfaEnrollmentMessage.UpdatedCode({ value }),
        submission,
        placeholder: TOTP_TEXTS.placeholder,
        autocomplete: "one-time-code",
        inputMode: TOTP_TEXTS.inputMode,
        maxLength: MFA_CODE_PASTE_TOLERANT_MAX_LENGTH,
        isAutoCorrectionOff: true,
        hint: TOTP_TEXTS.hint,
        maybeErrorMessage: maybeRejectedMessage(submission),
        enterKeyHint: "go",
      }),
      dialogFooterView(h, [
        buttonView(h, {
          label: "戻る",
          type: "button",
          look: "outlineInline",
          submission: Submission.Idle(),
          isBlocked: isSubmitting(submission),
          onClick: MfaEnrollmentMessage.ClickedBack(),
        }),
        buttonView(h, {
          label: "有効にする",
          type: "submit",
          look: "primaryInline",
          submission,
          isBlocked: false,
          icon: ShieldCheck,
        }),
      ]),
    ],
  });

const recoveryCodesView = (
  h: Html.H<MfaEnrollmentMessage>,
  recoveryCodes: Redacted.Redacted<ReadonlyArray<string>>,
): View.Element<MfaEnrollmentMessage> => {
  const codes = Redacted.value(recoveryCodes);
  return View.build(h.div.class("space-y-4"), [
    h.p
      .class("text-sm text-destructive")
      .children(
        "このダイアログを閉じると再表示できません。認証アプリを使えなくなった時の唯一の ログイン手段なので、必ず控えてから閉じてください。",
      ),
    View.build(
      h.ul
        .class("grid grid-cols-2 gap-2 rounded-md bg-muted p-3")
        .attrs({ role: "list", translate: "no" }),
      codes.map((code) => h.li.key(code).class("font-mono text-sm").children(code)),
    ),
    copyResultView(h, codes.join("\n"), "リカバリーコードをコピー"),
    dialogFooterView(h, [
      buttonView(h, {
        label: "控えたので閉じる",
        type: "button",
        look: "primaryInline",
        submission: Submission.Idle(),
        isBlocked: false,
        onClick: MfaEnrollmentMessage.RequestedClose(),
      }),
    ]),
  ]);
};

const stepView = (
  h: Html.H<MfaEnrollmentMessage>,
  { step, qrCode }: MfaEnrollmentModel,
): View.Element<MfaEnrollmentMessage> =>
  Step.match(step, {
    Starting: () => dialogLoadingStatusView(h, "読み込み中…"),
    Scan: ({ enrollment }) => scanView(h, enrollment, qrCode),
    Verify: (verify) => verifyView(h, verify),
    RecoveryCodes: ({ recoveryCodes }) => recoveryCodesView(h, recoveryCodes),
    Failed: ({ message }) => alertTextView(h, message),
  });

export const MfaEnrollmentNoDeps = Html.component({
  name: "MfaEnrollment",
  props: Schema.Struct({ showsOpener: Schema.Boolean }),
  model: MfaEnrollmentModel,
  message: MfaEnrollmentMessage,
  events: MfaEnrollmentEvents,
}).make({
  init: () => ({
    isOpen: false,
    step: Step.Starting(),
    maybeResumableEnrollment: Option.none(),
    qrCode: QrCode.Drawing(),
  }),
  update: {
    ClickedEnable: ($) =>
      $.model.isOpen
        ? $.model
        : Option.match($.model.maybeResumableEnrollment, {
            onNone: () =>
              $.evolve({
                isOpen: true,
                step: () => Step.Starting(),
                qrCode: () => QrCode.Drawing(),
              }).run(EnrollMfa.make()),
            onSome: (enrollment) =>
              $.evolve({ isOpen: true, step: () => Step.Scan({ enrollment }) }),
          }),
    RequestedClose: ($) =>
      !$.model.isOpen || isClosingBlocked($.model)
        ? $.model
        : $.evolve({ isOpen: false }).emit(
            ...(Step.guards.RecoveryCodes($.model.step)
              ? [MfaEnrollmentEvents.ClosedAfterEnabling()]
              : []),
          ),
    SettledClose: ($) =>
      !$.model.isOpen && Step.guards.RecoveryCodes($.model.step)
        ? $.evolve({ step: () => Step.Starting() })
        : $.model,
    SucceededEnrollMfa: ($, { enrollment }) =>
      whileStarting($.model, () =>
        $.evolve({
          step: () => Step.Scan({ enrollment }),
          maybeResumableEnrollment: Option.some(enrollment),
        }).run(
          DrawQrCode.make({ enrollmentId: enrollment.enrollmentId, totpUri: enrollment.totpUri }),
        ),
      ),
    FailedEnrollMfa: ($, { failure }) =>
      whileStarting($.model, () =>
        isLeavingFailure(failure)
          ? $.emit(LEAVING_EVENTS[failure])
          : $.evolve({ step: () => Step.Failed({ message: mfaFailureText(failure) }) }),
      ),
    SucceededDrawQrCode: ($, { enrollmentId, dataUrl }) =>
      forResumable($.model, enrollmentId, () =>
        $.evolve({ qrCode: () => QrCode.Drawn({ dataUrl }) }),
      ),
    FailedDrawQrCode: ($, { enrollmentId }) =>
      forResumable($.model, enrollmentId, () => $.evolve({ qrCode: () => QrCode.Unavailable() })),
    ClickedNext: ($) =>
      whileScanning($.model, ({ enrollment }) =>
        $.evolve({
          step: () => Step.Verify({ enrollment, code: "", submission: Submission.Idle() }),
        }),
      ),
    ClickedBack: ($) =>
      whileVerifying($.model, false, ({ enrollment }) =>
        $.evolve({ step: () => Step.Scan({ enrollment }) }),
      ),
    UpdatedCode: ($, { value }) =>
      whileVerifying($.model, false, (verify) =>
        $.evolve({
          step: () => UiStruct.evolve(verify, { code: value, submission: withoutRejection }),
        }),
      ),
    SubmittedCode: ($) =>
      whileVerifying($.model, false, (verify) => {
        const code = normalizeMfaCode(verify.code, "totp");
        return String.isEmpty(code)
          ? $.evolve({ step: () => rejected(verify, requiredErrorText(TOTP_TEXTS.label)) }).run(
              focusEnrollmentCode,
            )
          : $.evolve({
              step: () => UiStruct.evolve(verify, { submission: Submission.Submitting() }),
            }).run(ActivateMfa.make({ code, enrollmentId: verify.enrollment.enrollmentId }));
      }),
    SucceededActivateMfa: ($) =>
      whileVerifying($.model, true, ({ enrollment }) =>
        $.evolve({
          step: () => Step.RecoveryCodes({ recoveryCodes: enrollment.recoveryCodes }),
          maybeResumableEnrollment: Option.none(),
          qrCode: () => QrCode.Drawing(),
        }),
      ),
    FailedActivateMfa: ($, { failure }) =>
      whileVerifying($.model, true, (verify) =>
        isLeavingFailure(failure)
          ? $.emit(LEAVING_EVENTS[failure])
          : $.evolve({
              step: () => rejected(verify, mfaFailureText(failure)),
              maybeResumableEnrollment: (current) =>
                failure === "EnrollmentChanged" ? Option.none() : current,
            }).run(focusEnrollmentCode),
      ),
  },
  view: (h, model) =>
    View.build(h.div.class("contents"), [
      h.props.showsOpener &&
        View.build(h.div, [
          buttonView(h, {
            label: "有効にする",
            type: "button",
            look: "primarySmall",
            submission: Submission.Idle(),
            isBlocked: false,
            onClick: MfaEnrollmentMessage.ClickedEnable(),
          }),
        ]),
      dialogView(h, {
        key: "mfa-enrollment",
        open: model.isOpen,
        title: "多要素認証 (MFA) を有効にする",
        description: Step.guards.RecoveryCodes(model.step)
          ? "リカバリーコードを安全な場所に保管してください。"
          : "認証アプリを登録すると、ログイン時に確認コードの入力を求めます。",
        body: [stepView(h, model)],
        isClosingBlocked: isClosingBlocked(model),
        onRequestClose: MfaEnrollmentMessage.RequestedClose(),
        onClosed: MfaEnrollmentMessage.SettledClose(),
      }),
    ]),
});

export const MfaEnrollment = MfaEnrollmentNoDeps.pipe(
  Component.provide(Layer.mergeAll(EnrollMfa.layer, ActivateMfa.layer, DrawQrCode.layer)),
);
