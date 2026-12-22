import type { PasskeyListResponse } from "@core/passkey/passkey-contract";
import { isPasskeyLimitReached } from "@core/passkey/policy";
import { Array, DateTime, Effect, Layer, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { unavailableText } from "../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { Submission, submissionWhile } from "../shared/submission";
import { alertTextView } from "../shared/ui/alert-text-view";
import { buttonView } from "../shared/ui/button-view";
import { ConfirmationDialog, submit } from "../shared/ui/confirmation-dialog";
import { dialogFooterView } from "../shared/ui/dialog-view";
import { moveFocusTo, returnFocusToOpener } from "../shared/ui/focus-after-close";
import { settingRowView } from "../shared/ui/setting-row-view";
import { NoticeTone } from "../shared/ui/toast-view";
import { passkeyFailureText } from "./passkey-failure-messages";
import { type PasskeyApi, PasskeyRegistration, registerPasskey } from "./passkey-registration";
import { isPasskeySupported } from "./webauthn";

const UNKNOWN_PROVIDER_NAME = "パスキー";

const ListedPasskey = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.DateTimeUtc,
  maybeLastUsedAt: Schema.Option(Schema.DateTimeUtc),
  providerName: Schema.String,
});
type ListedPasskey = typeof ListedPasskey.Type;

export const PasskeyList = UiSchema.TaggedEnum({
  Failed: { failure: UndistinguishedFailure },
  Loading: {},
  Shown: { passkeys: Schema.Array(ListedPasskey), registrable: Schema.Boolean },
});
export type PasskeyList = typeof PasskeyList.Type;

const passkeyListOf = (wire: PasskeyListResponse, browserSupported: boolean): PasskeyList =>
  PasskeyList.Shown({
    passkeys: wire.passkeys.map((passkey) => ({
      id: passkey.id,
      createdAt: passkey.created_at,
      maybeLastUsedAt: Option.fromNullishOr(passkey.last_used_at),
      providerName: passkey.provider_name ?? UNKNOWN_PROVIDER_NAME,
    })),
    registrable: browserSupported,
  });

export const loadPasskeyList = (passkeyApi: PasskeyApi) =>
  Effect.all([passkeyApi.list(), isPasskeySupported]).pipe(
    Effect.map(([wire, browserSupported]) => passkeyListOf(wire, browserSupported)),
    messageOnFailure({
      failure: UndistinguishedFailure,
      asUnexpected: [],
      toMessage: (failure) => PasskeyList.Failed({ failure }),
    }),
  );

const RegistrationFailure = contractFailure([
  "RateLimited",
  "PasskeyRejected",
  "PasskeyAlreadyRegistered",
  "PasskeyLimitReached",
  "Unauthorized",
  "ReauthenticationRequired",
]);
type RegistrationFailure = typeof RegistrationFailure.Type;

const DeletionFailure = contractFailure(["RateLimited", "NotFound", "Unauthorized"]);
type DeletionFailure = typeof DeletionFailure.Type;

export const PasskeySettingsMessage = UiSchema.TaggedEnum({
  ClickedRegister: {},
  SucceededRegisterPasskey: {},
  CancelledRegisterPasskey: {},
  FailedRegisterPasskey: { failure: RegistrationFailure },
  ClickedDelete: { passkey: ListedPasskey },
  RequestedCloseDeletion: {},
  SettledDeletionClose: {},
  ClickedConfirmDeletion: {},
  SucceededDeletePasskey: {},
  FailedDeletePasskey: { failure: DeletionFailure },
});
type PasskeySettingsMessage = typeof PasskeySettingsMessage.Type;

export const PasskeySettingsEvents = UiSchema.TaggedEnum({
  Registered: {},
  Deleted: {},
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
  RequiredReauthentication: {},
});
type PasskeySettingsEvents = typeof PasskeySettingsEvents.Type;

export class RegisterPasskey extends Command.Service<RegisterPasskey>()("passkey/RegisterPasskey", {
  success: PasskeySettingsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        registerPasskey(client.passkey).pipe(
          Effect.map(
            PasskeyRegistration.$match({
              Registered: () => PasskeySettingsMessage.SucceededRegisterPasskey(),
              Cancelled: () => PasskeySettingsMessage.CancelledRegisterPasskey(),
            }),
          ),
          messageOnFailure({
            failure: RegistrationFailure,
            asUnexpected: ["PasskeyCreationFailed"],
            toMessage: (failure) => PasskeySettingsMessage.FailedRegisterPasskey({ failure }),
          }),
        );
    }),
  );
}

export class DeletePasskey extends Command.Service<DeletePasskey>()("passkey/DeletePasskey", {
  args: { passkeyId: Schema.String },
  success: PasskeySettingsMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ passkeyId }) =>
        client.passkey.delete({ params: { passkeyId } }).pipe(
          Effect.uninterruptible,
          Effect.as(PasskeySettingsMessage.SucceededDeletePasskey()),
          messageOnFailure({
            failure: DeletionFailure,
            asUnexpected: [],
            toMessage: (failure) => PasskeySettingsMessage.FailedDeletePasskey({ failure }),
          }),
        );
    }),
  );
}

const PASSKEY_TITLE_ID = "passkey-title";

const Registration = UiSchema.TaggedEnum({ Idle: {}, Registering: {} });

const Nothing = Schema.Null;

const PasskeySettingsModel = Schema.Struct({
  registration: Registration,
  confirmation: ConfirmationDialog.Model({
    target: ListedPasskey,
    draft: Nothing,
    submitted: Nothing,
  }),
});
type PasskeySettingsModel = typeof PasskeySettingsModel.Type;

const isRegistering = ({ registration }: PasskeySettingsModel): boolean =>
  Registration.guards.Registering(registration);

const isDeleting = ({ confirmation }: PasskeySettingsModel): boolean =>
  ConfirmationDialog.isSubmitting(confirmation);

const isOperating = (model: PasskeySettingsModel): boolean =>
  isRegistering(model) || isDeleting(model);

const whileIdle = <Next>(
  model: PasskeySettingsModel,
  next: () => Next,
): Next | PasskeySettingsModel => (isOperating(model) ? model : next());

const whileRegistering = <Next>(
  model: PasskeySettingsModel,
  next: () => Next,
): Next | PasskeySettingsModel => (isRegistering(model) ? next() : model);

const eventOfFailure = (failure: RegistrationFailure | DeletionFailure): PasskeySettingsEvents =>
  failure === "Unauthorized"
    ? PasskeySettingsEvents.RequiredSignIn()
    : failure === "ReauthenticationRequired"
      ? PasskeySettingsEvents.RequiredReauthentication()
      : PasskeySettingsEvents.Notified({ tone: "Error", text: passkeyFailureText(failure) });

const LIST_UNAVAILABLE = "パスキーの一覧を取得できませんでした。";

const dayFormatter = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });

const dayOf = (dateTime: DateTime.Utc): string => dayFormatter.format(DateTime.toDateUtc(dateTime));

const registeredOnText = (passkey: ListedPasskey): string => `登録日 ${dayOf(passkey.createdAt)}`;

const lastUsedOnText = (passkey: ListedPasskey): string =>
  `最後に使った日 ${Option.match(passkey.maybeLastUsedAt, { onNone: () => "未使用", onSome: dayOf })}`;

const passkeyText = (passkey: ListedPasskey): string =>
  `${passkey.providerName}、${registeredOnText(passkey)}、${lastUsedOnText(passkey)}`;

const passkeyItemView = (
  h: Html.H<PasskeySettingsMessage>,
  model: PasskeySettingsModel,
  passkey: ListedPasskey,
): View.Element<PasskeySettingsMessage> =>
  View.build(
    h.li
      .key(passkey.id)
      .class("flex items-center justify-between gap-3 py-2 text-sm text-muted-foreground"),
    [
      h.div
        .class("min-w-0")
        .children(
          h.p.class("font-medium text-foreground").children(passkey.providerName),
          h.p
            .class("mt-1 flex flex-wrap gap-x-4 gap-y-1")
            .children(
              h.span.children(registeredOnText(passkey)),
              h.span.children(lastUsedOnText(passkey)),
            ),
        ),
      buttonView(h, {
        label: "削除",
        accessibleNamePrefix: `${passkeyText(passkey)} のパスキーを`,
        type: "button",
        look: "ghostSmall",
        submission: Submission.Idle(),
        isBlocked: isOperating(model),
        onClick: PasskeySettingsMessage.ClickedDelete({ passkey }),
      }),
    ],
  );

const passkeysView = (
  h: Html.H<PasskeySettingsMessage>,
  model: PasskeySettingsModel,
  passkeys: ReadonlyArray<ListedPasskey>,
): View.Element<PasskeySettingsMessage> =>
  Array.match(passkeys, {
    onEmpty: () =>
      View.build(h.p.class("mt-2 text-sm text-muted-foreground"), ["登録したパスキーはありません"]),
    onNonEmpty: (listed) =>
      View.build(
        h.ul.attr("role", "list").class("mt-2 divide-y"),
        listed.map((passkey) => passkeyItemView(h, model, passkey)),
      ),
  });

const LIMIT_NOTICE_ID = "passkey-limit-notice";

const limitNoticeView = (h: Html.H<PasskeySettingsMessage>): View.Element<PasskeySettingsMessage> =>
  View.build(h.p.id(LIMIT_NOTICE_ID).class("mt-2 text-sm text-muted-foreground"), [
    "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。",
  ]);

const registerButtonView = (
  h: Html.H<PasskeySettingsMessage>,
  model: PasskeySettingsModel,
  limitReached: boolean,
): View.Element<PasskeySettingsMessage> =>
  buttonView(h, {
    label: "登録する",
    type: "button",
    look: "outlineSmall",
    submission: submissionWhile(isRegistering(model)),
    isBlocked: isDeleting(model) || limitReached,
    ...(limitReached ? { describedBy: LIMIT_NOTICE_ID } : {}),
    onClick: PasskeySettingsMessage.ClickedRegister(),
  });

const deletionDialogView = (
  h: Html.H<PasskeySettingsMessage>,
  model: PasskeySettingsModel,
): View.Node<PasskeySettingsMessage> =>
  ConfirmationDialog.view(h, model.confirmation, {
    key: "passkey-deletion",
    title: "パスキーの削除",
    description: Option.match(ConfirmationDialog.contextOf(model.confirmation), {
      onNone: () => "",
      onSome: ({ target }) =>
        `${passkeyText(target)} のパスキーを削除します。削除すると、このパスキーではログインできなくなります。`,
    }),
    body: [
      dialogFooterView(h, [
        buttonView(h, {
          label: "キャンセル",
          type: "button",
          look: "outlineInline",
          submission: Submission.Idle(),
          isBlocked: isOperating(model),
          onClick: PasskeySettingsMessage.RequestedCloseDeletion(),
        }),
        buttonView(h, {
          label: "削除する",
          type: "button",
          look: "destructive",
          submission: submissionWhile(isDeleting(model)),
          isBlocked: false,
          onClick: PasskeySettingsMessage.ClickedConfirmDeletion(),
        }),
      ]),
    ],
    onRequestClose: PasskeySettingsMessage.RequestedCloseDeletion(),
    onClosed: PasskeySettingsMessage.SettledDeletionClose(),
  });

const passkeyRowView = (
  h: Html.H<PasskeySettingsMessage>,
  row: Readonly<{
    details: View.Children<PasskeySettingsMessage, never>;
    actions: View.Children<PasskeySettingsMessage, never>;
  }>,
): View.Element<PasskeySettingsMessage> =>
  settingRowView(h, {
    titleId: PASSKEY_TITLE_ID,
    title: "パスキー",
    description: "指紋・顔認証・PIN でログインできます",
    ...row,
  });

export const PasskeySettingsNoDeps = Html.component({
  name: "PasskeySettings",
  props: Schema.Struct({ list: PasskeyList }),
  model: PasskeySettingsModel,
  message: PasskeySettingsMessage,
  events: PasskeySettingsEvents,
}).make({
  init: () => ({ registration: Registration.Idle(), confirmation: ConfirmationDialog.init }),
  update: {
    ClickedRegister: ($) =>
      whileIdle($.model, () =>
        $.evolve({ registration: Registration.Registering() }).run(RegisterPasskey.make()),
      ),
    SucceededRegisterPasskey: ($) =>
      whileRegistering($.model, () =>
        $.evolve({ registration: Registration.Idle() }).emit(PasskeySettingsEvents.Registered()),
      ),
    CancelledRegisterPasskey: ($) =>
      whileRegistering($.model, () => $.evolve({ registration: Registration.Idle() })),
    FailedRegisterPasskey: ($, { failure }) =>
      whileRegistering($.model, () =>
        $.evolve({ registration: Registration.Idle() }).emit(eventOfFailure(failure)),
      ),
    ClickedDelete: ($, { passkey }) =>
      whileIdle($.model, () =>
        ConfirmationDialog.stepped(
          ConfirmationDialog.open($.model.confirmation, { target: passkey, draft: null }),
          (confirmation) => $.evolve({ confirmation }),
        ),
      ),
    RequestedCloseDeletion: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SettledDeletionClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.settle($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    ClickedConfirmDeletion: ($) =>
      whileIdle($.model, () =>
        ConfirmationDialog.stepped(
          ConfirmationDialog.confirm($.model.confirmation, ({ target, draft }) =>
            submit({
              draft,
              submitted: null,
              commands: [DeletePasskey.make({ passkeyId: target.id })],
            }),
          ),
          (confirmation) => $.evolve({ confirmation }),
        ),
      ),
    SucceededDeletePasskey: ($) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen(
          $.model.confirmation,
          PasskeySettingsEvents.Deleted(),
          moveFocusTo(PASSKEY_TITLE_ID),
        ),
        (confirmation) => $.evolve({ confirmation }),
        (event) => event,
      ),
    FailedDeletePasskey: ($, { failure }) =>
      ConfirmationDialog.stepped(
        ConfirmationDialog.closeThen(
          $.model.confirmation,
          eventOfFailure(failure),
          returnFocusToOpener,
        ),
        (confirmation) => $.evolve({ confirmation }),
        (event) => event,
      ),
  },
  view: (h, model) =>
    PasskeyList.match(h.props.list, {
      Loading: () => View.text(""),
      Failed: ({ failure }) =>
        passkeyRowView(h, {
          details: [
            alertTextView(h, unavailableText(LIST_UNAVAILABLE, failure)),
            deletionDialogView(h, model),
          ],
          actions: [],
        }),
      Shown: ({ passkeys, registrable }) => {
        const limitReached = registrable && isPasskeyLimitReached(passkeys.length);
        return passkeyRowView(h, {
          details: [
            limitReached && limitNoticeView(h),
            passkeysView(h, model, passkeys),
            deletionDialogView(h, model),
          ],
          actions: registrable ? [registerButtonView(h, model, limitReached)] : [],
        });
      },
    }),
});

export const PasskeySettings = PasskeySettingsNoDeps.pipe(
  Component.provide(Layer.mergeAll(RegisterPasskey.layer, DeletePasskey.layer)),
);
