import { Array, DateTime, Effect, Layer, Option, Schema, String } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { RedirectTargetSearch } from "@core/invitation/accept-path";
import { InvitableEmail } from "@core/invitation/invitation-contract";
import { RoleSchema } from "@core/membership/membership-contract";
import { roleLabelJa } from "@core/membership/role-label";

import { separatorView } from "../account/account-page-header-view";
import { PageOperations } from "../account/page-operations";
import {
  type FailureMessages,
  type ReloadTexts,
  staleNoticeOf,
  textsWhenAlreadyGone,
  transportOutcomeTexts,
  unavailableText,
} from "../shared/failure-message";
import { focusField } from "../shared/focus-field";
import { maybeFieldError } from "../shared/required-field";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../shared/spa-contract-failure";
import { type DeclaredFailure, SpaHttpClient } from "../shared/spa-http-client";
import { isSubmitting, Submission } from "../shared/submission";
import { alertTextView } from "../shared/ui/alert-text-view";
import { buttonView } from "../shared/ui/button-view";
import { formView } from "../shared/ui/form-view";
import { spinnerView } from "../shared/ui/icon-view";
import { inputView } from "../shared/ui/input-view";
import { fieldSelectView, SelectLabel } from "../shared/ui/select-view";
import { NoticeTone } from "../shared/ui/toast-view";
import { parseRedirectTarget } from "./redirect-target";

const PendingInvitation = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: RoleSchema,
  expiresAtText: Schema.String,
});
type PendingInvitation = typeof PendingInvitation.Type;

const Pending = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { listNumber: Schema.Int, invitations: Schema.Array(PendingInvitation) },
});

const RevokeProgress = UiSchema.TaggedEnum({
  Idle: {},
  Revoking: { invitationId: Schema.String },
});

const isRevoking = RevokeProgress.is("Revoking");

export const Reload = UiSchema.TaggedEnum({
  Opened: {},
  Sent: { reused: Schema.Boolean },
  Revoked: {},
  RevokeTargetGone: {},
});
type Reload = typeof Reload.Type;

const MemberInvitationsProps = Schema.Struct({
  companyId: Schema.String,
  assignableRoles: Schema.Array(RoleSchema),
  redirectSearch: RedirectTargetSearch,
});

const MemberInvitationsModel = Schema.Struct({
  emailDraft: Schema.String,
  roleDraft: RoleSchema,
  showsRequiredErrors: Schema.Boolean,
  sending: Submission,
  revoking: RevokeProgress,
  pending: Pending,
  listNumber: Schema.Int,
});
type MemberInvitationsModel = typeof MemberInvitationsModel.Type;

const LoadInvitationsFailure = contractFailure(["Unauthorized"]);
const CreateInvitationFailure = contractFailure(["Forbidden", "RateLimited", "Unauthorized"]);
const RevokeInvitationFailure = contractFailure([
  "Forbidden",
  "NotFoundOrNotPending",
  "Unauthorized",
]);

export const MemberInvitationsMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  SelectedRole: { value: Schema.String },
  SubmittedInvitation: {},
  SucceededCreateInvitation: { reused: Schema.Boolean },
  FailedCreateInvitation: { failure: CreateInvitationFailure },
  ClickedRevoke: { invitationId: Schema.String },
  SucceededRevokeInvitation: {},
  FailedRevokeInvitation: { failure: RevokeInvitationFailure },
  SucceededLoadInvitations: {
    listNumber: Schema.Int,
    reload: Reload,
    invitations: Schema.Array(PendingInvitation),
  },
  FailedLoadInvitations: {
    listNumber: Schema.Int,
    reload: Reload,
    failure: LoadInvitationsFailure,
  },
});
type MemberInvitationsMessage = typeof MemberInvitationsMessage.Type;

export const MemberInvitationsEvents = UiSchema.TaggedEnum({
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
});
type MemberInvitationsEvents = typeof MemberInvitationsEvents.Type;

const INVITATIONS_UNAVAILABLE = "招待中の一覧を取得できませんでした。";
const INVITE_FAILED = "招待の送信に失敗しました。";
const REVOKE_FAILED = "招待の取り消しに失敗しました。";

const DECLARED_CREATE_FAILURE_MESSAGES: FailureMessages<DeclaredFailure<"invitation", "create">> = {
  RateLimited: "招待の送信回数が上限に達しました。時間をおいて再試行してください。",
  Forbidden: "招待する権限がありません。",
};

const CREATE_FAILURE_MESSAGES = {
  ...DECLARED_CREATE_FAILURE_MESSAGES,
  ...transportOutcomeTexts(INVITE_FAILED),
};

const DECLARED_REVOKE_FAILURE_MESSAGES: FailureMessages<
  Exclude<DeclaredFailure<"invitation", "revoke">, Readonly<{ _tag: "NotFoundOrNotPending" }>>
> = {
  Forbidden: "招待を取り消す権限がありません。",
};

const REVOKE_FAILURE_MESSAGES = {
  ...DECLARED_REVOKE_FAILURE_MESSAGES,
  ...transportOutcomeTexts(REVOKE_FAILED),
};

const textsAfterSending = (reused: boolean): ReloadTexts =>
  reused
    ? {
        tone: "Success",
        doneText: "既存の招待を再送しました。",
        actionText: "既存の招待を再送しました",
      }
    : { tone: "Success", doneText: "招待を送信しました。", actionText: "招待を送信しました" };

const AFTER_REVOKE: ReloadTexts = {
  tone: "Success",
  doneText: "招待を取り消しました。",
  actionText: "招待を取り消しました",
};

const AFTER_INVITATION_GONE = textsWhenAlreadyGone(
  "この招待は既に受諾されたか、取り消されています",
);

const expiresAtFormatter = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

export const expiresAtTextOf = (expiresAt: string): Option.Option<string> =>
  Option.map(DateTime.make(expiresAt), (dateTime) =>
    expiresAtFormatter.format(DateTime.toDateUtc(dateTime)),
  );

export class LoadInvitations extends Command.Service<LoadInvitations>()(
  "invitation/LoadInvitations",
  {
    args: { companyId: Schema.String, listNumber: Schema.Int, reload: Reload },
    success: MemberInvitationsMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, listNumber, reload }) =>
        client.invitation.pending({ params: { companyId } }).pipe(
          Effect.map(({ invitations }) => {
            const maybeRows = Option.all(
              invitations.map(({ id, email, role, expires_at }) =>
                Option.map(expiresAtTextOf(expires_at), (expiresAtText) => ({
                  id,
                  email,
                  role,
                  expiresAtText,
                })),
              ),
            );
            return Option.match(maybeRows, {
              onNone: () =>
                MemberInvitationsMessage.FailedLoadInvitations({
                  listNumber,
                  reload,
                  failure: "Unexpected",
                }),
              onSome: (rows) =>
                MemberInvitationsMessage.SucceededLoadInvitations({
                  listNumber,
                  reload,
                  invitations: rows,
                }),
            });
          }),
          messageOnFailure({
            failure: LoadInvitationsFailure,
            asUnexpected: ["Forbidden"],
            toMessage: (failure) =>
              MemberInvitationsMessage.FailedLoadInvitations({ listNumber, reload, failure }),
          }),
        );
    }),
  );
}

export class CreateInvitation extends Command.Service<CreateInvitation>()(
  "invitation/CreateInvitation",
  {
    args: {
      companyId: Schema.String,
      email: InvitableEmail,
      role: RoleSchema,
      redirectSearch: RedirectTargetSearch,
    },
    success: MemberInvitationsMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, email, role, redirectSearch }) => {
        const redirectTarget = parseRedirectTarget(redirectSearch);
        return client.invitation
          .create({
            params: { companyId },
            payload: {
              email,
              role,
              ...(redirectTarget === undefined ? {} : { redirect_target: redirectTarget }),
            },
          })
          .pipe(
            Effect.uninterruptible,
            Effect.map(({ reused }) =>
              MemberInvitationsMessage.SucceededCreateInvitation({ reused }),
            ),
            messageOnFailure({
              failure: CreateInvitationFailure,
              asUnexpected: [],
              toMessage: (failure) => MemberInvitationsMessage.FailedCreateInvitation({ failure }),
            }),
          );
      };
    }),
  );
}

export class RevokeInvitation extends Command.Service<RevokeInvitation>()(
  "invitation/RevokeInvitation",
  {
    args: { companyId: Schema.String, invitationId: Schema.String },
    success: MemberInvitationsMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, invitationId }) =>
        client.invitation.revoke({ params: { companyId, invitationId } }).pipe(
          Effect.uninterruptible,
          Effect.as(MemberInvitationsMessage.SucceededRevokeInvitation()),
          messageOnFailure({
            failure: RevokeInvitationFailure,
            asUnexpected: [],
            toMessage: (failure) => MemberInvitationsMessage.FailedRevokeInvitation({ failure }),
          }),
        );
    }),
  );
}

const EMAIL_FIELD = { id: "invite-email", label: "メールアドレス" } as const;

const ROLE_SELECT_ID = "invite-role";

const focusInvitationEmail = focusField(EMAIL_FIELD.id);

const maybeInvitableEmail = (draft: string) =>
  Schema.decodeOption(InvitableEmail)(String.trim(draft));

const emailFieldOf = ({ emailDraft }: MemberInvitationsModel) => ({
  ...EMAIL_FIELD,
  value: emailDraft,
  isWellFormed: (value: string) => Option.isSome(maybeInvitableEmail(value)),
});

type InvitationsStep = Component.Step<
  MemberInvitationsModel,
  MemberInvitationsMessage,
  MemberInvitationsEvents
>;

const reloading = (step: InvitationsStep, companyId: string, reload: Reload) => {
  const listNumber = step.model.listNumber + 1;
  return step.evolve({ listNumber }).run(LoadInvitations.make({ companyId, listNumber, reload }));
};

const settledReload = (
  step: InvitationsStep,
  reload: Reload,
  noticeOf: (texts: ReloadTexts) => MemberInvitationsEvents,
): InvitationsStep => {
  const settledRevoke = (texts: ReloadTexts) =>
    step.evolve({ revoking: () => RevokeProgress.Idle() }).emit(noticeOf(texts));
  return Reload.match(reload, {
    Opened: () => step,
    Sent: ({ reused }) =>
      step.evolve({ sending: Submission.Idle() }).emit(noticeOf(textsAfterSending(reused))),
    Revoked: () => settledRevoke(AFTER_REVOKE),
    RevokeTargetGone: () => settledRevoke(AFTER_INVITATION_GONE),
  });
};

const doneNotice = ({ tone, doneText }: ReloadTexts) =>
  MemberInvitationsEvents.Notified({ tone, text: doneText });

const showsNewerList = ({ pending }: MemberInvitationsModel, listNumber: number) =>
  Pending.guards.Loaded(pending) && pending.listNumber > listNumber;

const inviteFormView = (
  h: Html.H<MemberInvitationsMessage>,
  { assignableRoles }: typeof MemberInvitationsProps.Type,
  model: MemberInvitationsModel,
  isCompanyChanging: boolean,
): View.Element<MemberInvitationsMessage> =>
  View.build(h.section.attr("aria-label", "メンバーを招待").class("space-y-4"), [
    h.h2.class("text-sm font-medium text-foreground").children("メンバーを招待"),
    formView(h, {
      onSubmit: MemberInvitationsMessage.SubmittedInvitation(),
      layout: "flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end",
      children: [
        View.build(h.div.class("flex-1"), [
          inputView(h, {
            ...EMAIL_FIELD,
            type: "email",
            value: model.emailDraft,
            onInput: (value) => MemberInvitationsMessage.UpdatedEmail({ value }),
            submission: model.sending,
            placeholder: "member@example.com",
            autocomplete: "off",
            enterKeyHint: "send",
            maybeErrorMessage: maybeFieldError(model.showsRequiredErrors, emailFieldOf(model)),
          }),
        ]),
        fieldSelectView(h, {
          id: ROLE_SELECT_ID,
          label: SelectLabel.Visible({ text: "役割" }),
          value: model.roleDraft,
          options: assignableRoles.map((role) => ({ value: role, label: roleLabelJa(role) })),
          isDisabled: isSubmitting(model.sending),
          onChange: (value) => MemberInvitationsMessage.SelectedRole({ value }),
          placement: "InForm",
        }),
        buttonView(h, {
          label: "招待する",
          type: "submit",
          look: "primaryInline",
          submission: model.sending,
          isBlocked: isCompanyChanging,
        }),
      ],
    }),
  ]);

const pendingRowView = (
  h: Html.H<MemberInvitationsMessage>,
  { id, email, role, expiresAtText }: PendingInvitation,
  { revoking }: MemberInvitationsModel,
  isCompanyChanging: boolean,
): View.Element<MemberInvitationsMessage> =>
  View.build(
    h.div
      .key(id)
      .class(
        "flex items-center justify-between gap-3 rounded-md border border-dashed border-border px-4 py-3 text-sm",
      ),
    [
      h.div
        .class("min-w-0")
        .children(
          h.p.attr("title", email).class("truncate font-medium text-foreground").children(email),
          h.p
            .class("text-xs text-muted-foreground")
            .children(`${roleLabelJa(role)} / 期限 ${expiresAtText}`),
        ),
      View.build(h.div.class("flex shrink-0 items-center gap-2"), [
        isRevoking(revoking) &&
          revoking.invitationId === id &&
          View.build(h.span.class("size-4 text-muted-foreground"), [spinnerView(h)]),
        buttonView(h, {
          label: "取消",
          type: "button",
          look: "outlineSmall",
          submission: Submission.Idle(),
          isBlocked: isCompanyChanging || isRevoking(revoking),
          onClick: MemberInvitationsMessage.ClickedRevoke({ invitationId: id }),
        }),
      ]),
    ],
  );

const pendingView = (
  h: Html.H<MemberInvitationsMessage>,
  model: MemberInvitationsModel,
  isCompanyChanging: boolean,
): View.Children<MemberInvitationsMessage, never> =>
  Pending.match(model.pending, {
    Loading: () => [],
    Failed: ({ failure }) => [
      separatorView(h, "my-8"),
      alertTextView(h, unavailableText(INVITATIONS_UNAVAILABLE, failure)),
    ],
    Loaded: ({ invitations }) =>
      Array.match(invitations, {
        onEmpty: () => [],
        onNonEmpty: (rows) => [
          separatorView(h, "my-8"),
          View.build(h.section.attr("aria-label", "招待中").class("space-y-2"), [
            h.h2.class("text-sm font-medium text-foreground").children("招待中"),
            rows.map((invitation) => pendingRowView(h, invitation, model, isCompanyChanging)),
          ]),
        ],
      }),
  });

export const MemberInvitationsNoDeps = Html.component({
  name: "MemberInvitations",
  props: MemberInvitationsProps,
  model: MemberInvitationsModel,
  message: MemberInvitationsMessage,
  events: MemberInvitationsEvents,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ sending, revoking }: MemberInvitationsModel) =>
        isSubmitting(sending) || isRevoking(revoking),
    },
  },
}).make({
  init: ($) =>
    $.set({
      emailDraft: "",
      roleDraft: "MEMBER",
      showsRequiredErrors: false,
      sending: Submission.Idle(),
      revoking: RevokeProgress.Idle(),
      pending: Pending.Loading(),
      listNumber: 0,
    }).run(
      LoadInvitations.make({
        companyId: $.props.companyId,
        listNumber: 0,
        reload: Reload.Opened(),
      }),
    ),
  update: {
    UpdatedEmail: ($, { value }) =>
      isSubmitting($.model.sending) ? $.model : $.evolve({ emailDraft: value }),
    SelectedRole: ($, { value }) =>
      Option.match(
        Array.findFirst($.props.assignableRoles, (role) => role === value),
        { onNone: () => $.model, onSome: (role) => $.evolve({ roleDraft: role }) },
      ),
    SubmittedInvitation: ($) => {
      if (isSubmitting($.model.sending)) {
        return $.model;
      }
      return Option.match(maybeInvitableEmail($.model.emailDraft), {
        onNone: () => $.evolve({ showsRequiredErrors: true }).run(focusInvitationEmail),
        onSome: (email) =>
          $.reads.operations.isCompanyChanging
            ? $.model
            : $.evolve({ sending: Submission.Submitting() }).run(
                CreateInvitation.make({
                  companyId: $.props.companyId,
                  email,
                  role: $.model.roleDraft,
                  redirectSearch: $.props.redirectSearch,
                }),
              ),
      });
    },
    SucceededCreateInvitation: ($, { reused }) =>
      isSubmitting($.model.sending)
        ? reloading(
            $.evolve({ emailDraft: "", showsRequiredErrors: false }),
            $.props.companyId,
            Reload.Sent({ reused }),
          )
        : $.model,
    FailedCreateInvitation: ($, { failure }) => {
      if (!isSubmitting($.model.sending)) {
        return $.model;
      }
      return failure === "Unauthorized"
        ? $.emit(MemberInvitationsEvents.RequiredSignIn())
        : $.evolve({ sending: Submission.Idle() }).emit(
            MemberInvitationsEvents.Notified({
              tone: "Error",
              text: CREATE_FAILURE_MESSAGES[failure],
            }),
          );
    },
    ClickedRevoke: ($, { invitationId }) =>
      isRevoking($.model.revoking) || $.reads.operations.isCompanyChanging
        ? $.model
        : $.evolve({ revoking: () => RevokeProgress.Revoking({ invitationId }) }).run(
            RevokeInvitation.make({ companyId: $.props.companyId, invitationId }),
          ),
    SucceededRevokeInvitation: ($) =>
      isRevoking($.model.revoking) ? reloading($, $.props.companyId, Reload.Revoked()) : $.model,
    FailedRevokeInvitation: ($, { failure }) => {
      if (!isRevoking($.model.revoking)) {
        return $.model;
      }
      if (failure === "NotFoundOrNotPending") {
        return reloading($, $.props.companyId, Reload.RevokeTargetGone());
      }
      return failure === "Unauthorized"
        ? $.emit(MemberInvitationsEvents.RequiredSignIn())
        : $.evolve({ revoking: () => RevokeProgress.Idle() }).emit(
            MemberInvitationsEvents.Notified({
              tone: "Error",
              text: REVOKE_FAILURE_MESSAGES[failure],
            }),
          );
    },
    SucceededLoadInvitations: ($, { listNumber, reload, invitations }) =>
      settledReload(
        showsNewerList($.model, listNumber)
          ? $
          : $.evolve({ pending: () => Pending.Loaded({ listNumber, invitations }) }),
        reload,
        doneNotice,
      ),
    FailedLoadInvitations: ($, { listNumber, reload, failure }) => {
      if (failure === "Unauthorized") {
        return $.emit(MemberInvitationsEvents.RequiredSignIn());
      }
      if (showsNewerList($.model, listNumber)) {
        return settledReload($, reload, doneNotice);
      }
      return settledReload(
        listNumber === $.model.listNumber && !Pending.guards.Loaded($.model.pending)
          ? $.evolve({ pending: () => Pending.Failed({ failure }) })
          : $,
        reload,
        ({ actionText }) =>
          MemberInvitationsEvents.Notified({
            tone: "Error",
            text: staleNoticeOf(actionText, failure),
          }),
      );
    },
  },
  view: (h, model) => {
    const { isCompanyChanging } = h.reads.operations;
    return View.build(h.div, [
      inviteFormView(h, h.props, model, isCompanyChanging),
      pendingView(h, model, isCompanyChanging),
    ]);
  },
});

export const MemberInvitations = MemberInvitationsNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(LoadInvitations.layer, CreateInvitation.layer, RevokeInvitation.layer),
  ),
);
