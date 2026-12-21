import type { PasskeyListResponse } from "@core/passkey/passkey-contract";
import { isPasskeyLimitReached } from "@core/passkey/policy";
import { Array, DateTime, Effect, Option, Schema } from "effect";
import { Command, Submodel, Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { defineTaggedUnion } from "foldkit/schema";
import { modifyFields } from "foldkit/struct";

import {
  forThisRequest,
  type PageRequest,
  PageRequestFields,
  firstPageRequest,
  pageRequestOf,
  withNextPageRequest,
} from "../../shared/page-request";
import { unavailableText } from "../../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../shared/foldkit/submission";
import { alertTextView } from "../../shared/foldkit/ui/alert-text-view";
import { buttonView } from "../../shared/foldkit/ui/button-view";
import {
  ConfirmationDialog,
  confirmationFoldsOf,
  Nothing,
  nothing,
  submit,
} from "../../shared/foldkit/ui/confirmation-dialog";
import {
  type FocusAfterClose,
  moveFocusTo,
  returnFocusToOpener,
} from "../../shared/foldkit/ui/focus-after-close";
import { Dialog, type DialogContent, dialogFooterView } from "../../shared/foldkit/ui/dialog-view";
import { settingRowView } from "../../shared/foldkit/ui/setting-row-view";
import { NoticeTone } from "../../shared/foldkit/ui/toast-view";
import { passkeyFailureText } from "../passkey-failure-messages";
import { PasskeyRegistration, registerPasskey } from "../passkey-registration";
import { isPasskeySupported } from "../webauthn";

type PasskeyApi = SpaHttpClient["Service"]["passkey"];

const UNKNOWN_PROVIDER_NAME = "パスキー";

const ListedPasskey = Schema.Struct({
  id: Schema.String,
  createdAt: Schema.DateTimeUtc,
  maybeLastUsedAt: Schema.Option(Schema.DateTimeUtc),
  providerName: Schema.String,
});
type ListedPasskey = typeof ListedPasskey.Type;

export const PasskeyList = defineTaggedUnion({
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

const Registration = defineTaggedUnion({
  Idle: {},
  Registering: {},
});

export const OutMessage = defineMessageUnion({
  Registered: {},
  Deleted: {},
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
  RequiredReauthentication: {},
});
export type OutMessage = typeof OutMessage.Type;

export const Model = Schema.Struct({
  registration: Registration,
  confirmation: ConfirmationDialog.Model({
    target: ListedPasskey,
    draft: Nothing,
    submitted: Nothing,
    report: OutMessage,
  }),
  ...PageRequestFields,
});
export type Model = typeof Model.Type;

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

export const Message = defineMessageUnion({
  ClickedRegister: {},
  SucceededRegisterPasskey: PageRequestFields,
  CancelledRegisterPasskey: PageRequestFields,
  FailedRegisterPasskey: { ...PageRequestFields, failure: RegistrationFailure },
  ClickedDelete: { passkey: ListedPasskey },
  ClickedCancelDeletion: {},
  ClickedConfirmDeletion: {},
  GotDialogMessage: { message: Dialog.Message },
  SucceededDeletePasskey: PageRequestFields,
  FailedDeletePasskey: { ...PageRequestFields, failure: DeletionFailure },
});
export type Message = typeof Message.Type;

export const RegisterPasskey = Command.define("RegisterPasskey", {
  args: PageRequestFields,
  messages: [
    Message.SucceededRegisterPasskey,
    Message.CancelledRegisterPasskey,
    Message.FailedRegisterPasskey,
  ],
  execute: (request) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const registration = yield* registerPasskey(client.passkey);
      return PasskeyRegistration.$match(registration, {
        Registered: () => Message.SucceededRegisterPasskey(request),
        Cancelled: () => Message.CancelledRegisterPasskey(request),
      });
    }).pipe(
      messageOnFailure({
        failure: RegistrationFailure,
        asUnexpected: ["PasskeyCreationFailed"],
        toMessage: (failure) => Message.FailedRegisterPasskey({ ...request, failure }),
      }),
    ),
});

export const DeletePasskey = Command.define("DeletePasskey", {
  args: { ...PageRequestFields, passkeyId: Schema.String },
  messages: [Message.SucceededDeletePasskey, Message.FailedDeletePasskey],
  execute: ({ passkeyId, ...request }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.passkey.delete({ params: { passkeyId } });
      return Message.SucceededDeletePasskey(request);
    }).pipe(
      messageOnFailure({
        failure: DeletionFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedDeletePasskey({ ...request, failure }),
      }),
    ),
});

const DIALOG_ID = "passkey-deletion-dialog";

const PASSKEY_TITLE_ID = "passkey-title";

export const init = (visit: number): Model => ({
  registration: Registration.Idle(),
  confirmation: ConfirmationDialog.init({ id: DIALOG_ID }),
  ...firstPageRequest(visit),
});

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

const isRegistering = (model: Model) => Registration.guards.Registering(model.registration);

export const isSubmitting = (model: Model) =>
  isRegistering(model) || confirmationFolds.isSubmitting(model);

const backToIdle = (model: Model): Model =>
  modifyFields(model, { registration: () => Registration.Idle() });

const confirmationFolds = confirmationFoldsOf<Model>()<Message>(Message.GotDialogMessage);

const whileIdle = (model: Model, next: () => UpdateReturn): UpdateReturn =>
  isSubmitting(model) ? { model } : next();

const startRegistration = (model: Model): UpdateReturn =>
  whileIdle(model, () => {
    const requested = withNextPageRequest(
      modifyFields(model, { registration: () => Registration.Registering() }),
    );
    return { model: requested, commands: [RegisterPasskey(pageRequestOf(requested))] };
  });

const openDeletion = (model: Model, passkey: ListedPasskey): UpdateReturn =>
  whileIdle(model, () => confirmationFolds.open(model, { target: passkey, draft: nothing }));

const confirmDeletion = (model: Model): UpdateReturn =>
  whileIdle(model, () =>
    confirmationFolds.confirm(model, ({ target, draft }) => {
      const requested = withNextPageRequest(model);
      return submit({
        model: requested,
        draft,
        submitted: nothing,
        commands: [DeletePasskey({ ...pageRequestOf(requested), passkeyId: target.id })],
      });
    }),
  );

const settleRegistration = (
  model: Model,
  response: PageRequest,
  maybeOutMessage: Option.Option<OutMessage>,
): UpdateReturn =>
  forThisRequest(model, response, () =>
    isRegistering(model)
      ? Option.match(maybeOutMessage, {
          onNone: () => ({ model: backToIdle(model) }),
          onSome: (outMessage) => ({ model: backToIdle(model), outMessage }),
        })
      : { model },
  );

const outMessageOfFailure = (failure: RegistrationFailure | DeletionFailure): OutMessage =>
  failure === "Unauthorized"
    ? OutMessage.RequiredSignIn()
    : failure === "ReauthenticationRequired"
      ? OutMessage.RequiredReauthentication()
      : OutMessage.Notified({ tone: "Error", text: passkeyFailureText(failure) });

const closeDeletionThen = (
  model: Model,
  response: PageRequest,
  outMessage: OutMessage,
  focusAfterClose: FocusAfterClose,
): UpdateReturn =>
  forThisRequest(model, response, () =>
    confirmationFolds.closeThen(model, outMessage, focusAfterClose),
  );

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    ClickedRegister: () => startRegistration(model),
    SucceededRegisterPasskey: (response) =>
      settleRegistration(model, response, Option.some(OutMessage.Registered())),
    CancelledRegisterPasskey: (response) => settleRegistration(model, response, Option.none()),
    FailedRegisterPasskey: ({ failure, ...response }) =>
      settleRegistration(model, response, Option.some(outMessageOfFailure(failure))),
    ClickedDelete: ({ passkey }) => openDeletion(model, passkey),
    ClickedCancelDeletion: () => confirmationFolds.cancel(model),
    ClickedConfirmDeletion: () => confirmDeletion(model),
    GotDialogMessage: ({ message: dialogMessage }) => confirmationFolds.fold(model, dialogMessage),
    SucceededDeletePasskey: (response) =>
      closeDeletionThen(model, response, OutMessage.Deleted(), moveFocusTo(PASSKEY_TITLE_ID)),
    FailedDeletePasskey: ({ failure, ...response }) =>
      closeDeletionThen(model, response, outMessageOfFailure(failure), returnFocusToOpener),
  });

const LIST_UNAVAILABLE = "パスキーの一覧を取得できませんでした。";

const dayFormatter = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium" });

const dayOf = (dateTime: DateTime.Utc): string => dayFormatter.format(DateTime.toDateUtc(dateTime));

const registeredOnText = (passkey: ListedPasskey): string => `登録日 ${dayOf(passkey.createdAt)}`;

const lastUsedOnText = (passkey: ListedPasskey): string =>
  `最後に使った日 ${Option.match(passkey.maybeLastUsedAt, { onNone: () => "未使用", onSome: dayOf })}`;

const passkeyText = (passkey: ListedPasskey): string =>
  `${passkey.providerName}、${registeredOnText(passkey)}、${lastUsedOnText(passkey)}`;

const passkeyItemView = (model: Model, passkey: ListedPasskey, h: HtmlBuilder<Message>): Html =>
  h.keyed("li")(
    passkey.id,
    [h.Class("flex items-center justify-between gap-3 py-2 text-sm text-muted-foreground")],
    [
      h.div(
        [h.Class("min-w-0")],
        [
          h.p([h.Class("font-medium text-foreground")], [passkey.providerName]),
          h.p(
            [h.Class("mt-1 flex flex-wrap gap-x-4 gap-y-1")],
            [h.span([], [registeredOnText(passkey)]), h.span([], [lastUsedOnText(passkey)])],
          ),
        ],
      ),
      buttonView(
        {
          label: "削除",
          accessibleNamePrefix: `${passkeyText(passkey)} のパスキーを`,
          type: "button",
          look: "ghostSmall",
          submission: Submission.Idle(),
          isBlocked: isSubmitting(model),
          onClick: Message.ClickedDelete({ passkey }),
        },
        h,
      ),
    ],
  );

const passkeysView = (
  model: Model,
  passkeys: ReadonlyArray<ListedPasskey>,
  h: HtmlBuilder<Message>,
): Html =>
  Array.isReadonlyArrayNonEmpty(passkeys)
    ? h.ul(
        [h.Role("list"), h.Class("mt-2 divide-y")],
        passkeys.map((passkey) => passkeyItemView(model, passkey, h)),
      )
    : h.p([h.Class("mt-2 text-sm text-muted-foreground")], ["登録したパスキーはありません"]);

const passkeyRowView = (
  details: ReadonlyArray<Html>,
  actions: ReadonlyArray<Html>,
  h: HtmlBuilder<Message>,
): Html =>
  settingRowView(
    {
      titleId: PASSKEY_TITLE_ID,
      title: "パスキー",
      description: "指紋・顔認証・PIN でログインできます",
      details,
      actions,
    },
    h,
  );

const LIMIT_NOTICE_ID = "passkey-limit-notice";

const limitNoticeView = (h: HtmlBuilder<Message>): Html =>
  h.p(
    [h.Id(LIMIT_NOTICE_ID), h.Class("mt-2 text-sm text-muted-foreground")],
    [
      "登録できるパスキーの数の上限に達しています。不要なパスキーを削除すると、新しく登録できます。",
    ],
  );

const registerButtonView = (model: Model, limitReached: boolean, h: HtmlBuilder<Message>): Html =>
  buttonView(
    {
      label: "登録する",
      type: "button",
      look: "outlineSmall",
      submission: submissionWhile(isRegistering(model)),
      isBlocked: confirmationFolds.isSubmitting(model) || limitReached,
      ...(limitReached ? { describedBy: LIMIT_NOTICE_ID } : {}),
      onClick: Message.ClickedRegister(),
    },
    h,
  );

const deletionContent = (
  model: Model,
  maybePasskey: Option.Option<ListedPasskey>,
  h: HtmlBuilder<Message>,
): Omit<DialogContent, "isClosingBlocked"> => ({
  title: "パスキーの削除",
  description: Option.match(maybePasskey, {
    onNone: () => "",
    onSome: (passkey) =>
      `${passkeyText(passkey)} のパスキーを削除します。削除すると、このパスキーではログインできなくなります。`,
  }),
  body: [
    dialogFooterView(
      [
        buttonView(
          {
            label: "キャンセル",
            type: "button",
            look: "outlineInline",
            submission: Submission.Idle(),
            isBlocked: isSubmitting(model),
            onClick: Message.ClickedCancelDeletion(),
          },
          h,
        ),
        buttonView(
          {
            label: "削除する",
            type: "button",
            look: "destructive",
            submission: submissionWhile(confirmationFolds.isSubmitting(model)),
            isBlocked: false,
            onClick: Message.ClickedConfirmDeletion(),
          },
          h,
        ),
      ],
      h,
    ),
  ],
});

const deletionDialogView = (model: Model, h: HtmlBuilder<Message>): Html =>
  confirmationFolds.view(
    model,
    deletionContent(
      model,
      Option.map(confirmationFolds.contextOf(model), ({ target }) => target),
      h,
    ),
    h,
  );

export const view = Submodel.defineView<Model, Message, Readonly<{ list: PasskeyList }>>(
  (model, { list }, h) =>
    PasskeyList.match(list, {
      Loading: () => null,
      Failed: ({ failure }) =>
        passkeyRowView(
          [
            alertTextView(unavailableText(LIST_UNAVAILABLE, failure), h),
            deletionDialogView(model, h),
          ],
          [],
          h,
        ),
      Shown: ({ passkeys, registrable }) => {
        const limitReached = registrable && isPasskeyLimitReached(passkeys.length);
        return passkeyRowView(
          [
            limitReached ? limitNoticeView(h) : null,
            passkeysView(model, passkeys, h),
            deletionDialogView(model, h),
          ],
          registrable ? [registerButtonView(model, limitReached, h)] : [],
          h,
        );
      },
    }),
);
