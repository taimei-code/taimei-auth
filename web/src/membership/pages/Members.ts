import { Effect, Layer, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";

import { RoleSchema } from "@core/membership/membership-contract";
import { canInviteRole, isAtLeast, type Role } from "@core/membership/policy";
import { roleLabelJa } from "@core/membership/role-label";

import {
  accountPageHeaderView,
  focusPageTitle,
  listEmptyView,
  separatorView,
} from "../../account/account-page-header-view";
import {
  CompanyMemberships,
  maybeCurrentMembership,
  unavailableView,
  unselectedView,
} from "../../account/current-company";
import { membershipRemoval } from "../../account/membership-removal";
import { MembersPage, PageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { ReadSignedInUserId } from "../../auth/read-signed-in-user-id";
import { MemberInvitations } from "../../invitation/member-invitations";
import {
  type FailureMessages,
  type ReloadTexts,
  staleNoticeOf,
  textsWhenAlreadyGone,
  transportOutcomeTexts,
  unavailableText,
} from "../../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { type DeclaredFailure, SpaHttpClient } from "../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../shared/submission";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import { alertTextView } from "../../shared/ui/alert-text-view";
import { buttonView } from "../../shared/ui/button-view";
import { ConfirmationDialog, submit } from "../../shared/ui/confirmation-dialog";
import { dialogFooterView } from "../../shared/ui/dialog-view";
import {
  type FocusAfterClose,
  moveFocusTo,
  returnFocusToOpener,
} from "../../shared/ui/focus-after-close";
import { listLoadingStatusView, spinnerView } from "../../shared/ui/icon-view";
import { fieldSelectView, SelectLabel } from "../../shared/ui/select-view";
import { NoticeTone } from "../../shared/ui/toast-view";
import { memberLabel } from "../member-label";

const Member = Schema.Struct({
  userId: Schema.String,
  label: Schema.String,
  email: Schema.String,
  role: RoleSchema,
});
type Member = typeof Member.Type;

const MemberList = UiSchema.TaggedEnum({
  Loading: {},
  Failed: { failure: UndistinguishedFailure },
  Loaded: { members: Schema.Array(Member) },
});

const RoleChange = UiSchema.TaggedEnum({
  Idle: {},
  Changing: { userId: Schema.String },
});

const isChangingRole = RoleChange.is("Changing");

export const MembersReload = UiSchema.TaggedEnum({
  Opened: {},
  ChangedRole: { label: Schema.String, role: RoleSchema },
  Removed: { isAccountDeleted: Schema.Boolean },
  RoleChangeTargetGone: { userId: Schema.String },
  RemovalTargetGone: {},
});
type MembersReload = typeof MembersReload.Type;

const Nothing = Schema.Null;

const MembersModel = Schema.Struct({
  maybeSelfUserId: Schema.Option(Schema.String),
  list: MemberList,
  roleChange: RoleChange,
  confirmation: ConfirmationDialog.Model({ target: Member, draft: Nothing, submitted: Nothing }),
});
type MembersModel = typeof MembersModel.Type;

const LoadMembersFailure = contractFailure(["Unauthorized"]);
const MemberChangeFailure = contractFailure(["Forbidden", "NotFound", "LastOwner", "Unauthorized"]);

export const MembersMessage = UiSchema.TaggedEnum({
  CompletedReadSelfUserId: { maybeUserId: Schema.Option(Schema.String) },
  SucceededLoadMembers: { reload: MembersReload, members: Schema.Array(Member) },
  FailedLoadMembers: { reload: MembersReload, failure: LoadMembersFailure },
  SelectedRole: { member: Member, value: Schema.String },
  SucceededChangeRole: { label: Schema.String, role: RoleSchema },
  FailedChangeRole: { failure: MemberChangeFailure },
  ClickedRemove: { member: Member },
  RequestedClose: {},
  SettledClose: {},
  ClickedConfirmRemoval: {},
  SucceededRemoveMember: { isAccountDeleted: Schema.Boolean },
  FailedRemoveMember: { failure: MemberChangeFailure },
  NotifiedInvitations: { tone: NoticeTone, text: Schema.String },
  RequiredSignInInvitations: {},
});
type MembersMessage = typeof MembersMessage.Type;

const MEMBERS_UNAVAILABLE = "メンバーの一覧を取得できませんでした。";
const ROLE_CHANGE_FAILED = "役割の変更に失敗しました。";
const REMOVAL_FAILED = "メンバーの削除に失敗しました。";

type ReloadedFailure = Readonly<{ _tag: "NotFound" }>;

const DECLARED_ROLE_CHANGE_FAILURE_MESSAGES: FailureMessages<
  Exclude<DeclaredFailure<"membership", "changeRole">, ReloadedFailure>
> = {
  LastOwner: "最後のオーナーを降格することはできません。",
  Forbidden: "この役割変更を行う権限がありません。",
};

const ROLE_CHANGE_FAILURE_MESSAGES = {
  ...DECLARED_ROLE_CHANGE_FAILURE_MESSAGES,
  ...transportOutcomeTexts(ROLE_CHANGE_FAILED),
};

const DECLARED_REMOVAL_FAILURE_MESSAGES: FailureMessages<
  Exclude<DeclaredFailure<"membership", "remove">, ReloadedFailure>
> = {
  LastOwner: "最後のオーナーは削除できません。",
  Forbidden: REMOVAL_FAILED,
};

const REMOVAL_FAILURE_MESSAGES = {
  ...DECLARED_REMOVAL_FAILURE_MESSAGES,
  ...transportOutcomeTexts(REMOVAL_FAILED),
};

const textsAfterRoleChange = (label: string, role: Role): ReloadTexts => ({
  tone: "Success",
  doneText: `${label} の役割を${roleLabelJa(role)}に変更しました。`,
  actionText: "役割を変更しました",
});

const textsAfterRemoval = (isAccountDeleted: boolean): ReloadTexts =>
  isAccountDeleted
    ? {
        tone: "Success",
        doneText: "メンバーを削除しました。他に所属が無いためアカウントも削除されました。",
        actionText: "メンバーとアカウントを削除しました",
      }
    : {
        tone: "Success",
        doneText: "メンバーを削除しました。",
        actionText: "メンバーを削除しました",
      };

const AFTER_MEMBER_GONE = textsWhenAlreadyGone("このメンバーは既に事業所から外れています");

const readSelfUserId = ReadSignedInUserId.make().pipe(
  Command.map((maybeUserId) => MembersMessage.CompletedReadSelfUserId({ maybeUserId })),
);

export class LoadMembers extends Command.Service<LoadMembers>()("membership/LoadMembers", {
  args: { companyId: Schema.String, reload: MembersReload },
  success: MembersMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, reload }) =>
        client.membership.list({ params: { companyId } }).pipe(
          Effect.map(({ members }) =>
            MembersMessage.SucceededLoadMembers({
              reload,
              members: members.map((member) => ({
                userId: member.user_id,
                label: memberLabel(member),
                email: member.user_email,
                role: member.role,
              })),
            }),
          ),
          messageOnFailure({
            failure: LoadMembersFailure,
            asUnexpected: ["Forbidden"],
            toMessage: (failure) => MembersMessage.FailedLoadMembers({ reload, failure }),
          }),
        );
    }),
  );
}

export class ChangeRole extends Command.Service<ChangeRole>()("membership/ChangeRole", {
  args: { companyId: Schema.String, member: Member, role: RoleSchema },
  success: MembersMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId, member, role }) =>
        client.membership
          .changeRole({
            params: { companyId, targetUserId: member.userId },
            payload: { role },
          })
          .pipe(
            Effect.uninterruptible,
            Effect.as(MembersMessage.SucceededChangeRole({ label: member.label, role })),
            messageOnFailure({
              failure: MemberChangeFailure,
              asUnexpected: [],
              toMessage: (failure) => MembersMessage.FailedChangeRole({ failure }),
            }),
          );
    }),
  );
}

export class RemoveMember extends Command.Service<RemoveMember>()("membership/RemoveMember", {
  args: { companyId: Schema.String, userId: Schema.String },
  success: MembersMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const removal = yield* membershipRemoval;
      return ({ companyId, userId }) =>
        removal
          .ofOtherMember(
            client.membership.remove({ params: { companyId, targetUserId: userId } }),
            (isAccountDeleted) => MembersMessage.SucceededRemoveMember({ isAccountDeleted }),
          )
          .pipe(
            messageOnFailure({
              failure: MemberChangeFailure,
              asUnexpected: [],
              toMessage: (failure) => MembersMessage.FailedRemoveMember({ failure }),
            }),
          );
    }),
  );
}

const ROLES_IN_SELECT_ORDER: ReadonlyArray<Role> = ["MEMBER", "ADMIN", "OWNER"];

const canManage = (role: Role) => isAtLeast(role, "ADMIN");

const assignableRolesOf = (actorRole: Role): ReadonlyArray<Role> =>
  ROLES_IN_SELECT_ORDER.filter((role) => canInviteRole(actorRole, role));

const isOperating = ({ roleChange, confirmation }: MembersModel) =>
  isChangingRole(roleChange) || ConfirmationDialog.isSubmitting(confirmation);

type MembersStep = Component.Step<MembersModel, MembersMessage, PageEvents>;

const closedRemoval = (
  step: MembersStep,
  notice: PageEvents,
  focusAfterClose: FocusAfterClose = moveFocusTo(ACCOUNT_PAGE_TITLE_ID),
) =>
  ConfirmationDialog.stepped(
    ConfirmationDialog.closeThen(step.model.confirmation, notice, focusAfterClose),
    (confirmation) => step.evolve({ confirmation }),
    (event) => event,
  );

const settledRoleChange = (step: MembersStep, notice: PageEvents) =>
  step.evolve({ roleChange: () => RoleChange.Idle() }).emit(notice);

const isListed = ({ list }: MembersModel, userId: string) =>
  MemberList.guards.Loaded(list) && list.members.some((member) => member.userId === userId);

const settledReload = (
  step: MembersStep,
  reload: MembersReload,
  noticeOf: (texts: ReloadTexts) => PageEvents,
) =>
  MembersReload.match(reload, {
    Opened: () => step,
    ChangedRole: ({ label, role }) =>
      settledRoleChange(step, noticeOf(textsAfterRoleChange(label, role))),
    Removed: ({ isAccountDeleted }) =>
      closedRemoval(step, noticeOf(textsAfterRemoval(isAccountDeleted))),
    RoleChangeTargetGone: ({ userId }) => {
      const settled = settledRoleChange(step, noticeOf(AFTER_MEMBER_GONE));
      return isListed(step.model, userId) ? settled : settled.run(focusPageTitle);
    },
    RemovalTargetGone: () => closedRemoval(step, noticeOf(AFTER_MEMBER_GONE)),
  });

const reloading = ($: MembersStep, companyMemberships: CompanyMemberships, reload: MembersReload) =>
  Option.match(maybeCurrentMembership(companyMemberships), {
    onNone: () => $,
    onSome: ({ companyId }) => $.run(LoadMembers.make({ companyId, reload })),
  });

type ListState = Readonly<{ actorRole: Role; model: MembersModel; isCompanyChanging: boolean }>;

const isSelf = ({ maybeSelfUserId }: MembersModel, { userId }: Member) =>
  Option.contains(maybeSelfUserId, userId);

const canOperateOn = ({ actorRole, model }: ListState, member: Member) =>
  canManage(actorRole) &&
  Option.isSome(model.maybeSelfUserId) &&
  !isSelf(model, member) &&
  assignableRolesOf(actorRole).includes(member.role);

const isOperatingOn = ({ roleChange, confirmation }: MembersModel, { userId }: Member) =>
  (isChangingRole(roleChange) && roleChange.userId === userId) ||
  (ConfirmationDialog.isSubmitting(confirmation) &&
    Option.exists(
      ConfirmationDialog.contextOf(confirmation),
      ({ target }) => target.userId === userId,
    ));

const operationsView = (
  h: Html.H<MembersMessage>,
  state: ListState,
  member: Member,
): View.Children<MembersMessage, never> => {
  if (!canOperateOn(state, member)) {
    return [
      h.span.class("text-xs font-medium text-muted-foreground").children(roleLabelJa(member.role)),
    ];
  }
  const isBlocked = state.isCompanyChanging || isOperating(state.model);
  return [
    fieldSelectView(h, {
      id: `member-role-${member.userId}`,
      label: SelectLabel.AriaOnly({ text: `${member.email} の役割` }),
      value: member.role,
      options: assignableRolesOf(state.actorRole).map((role) => ({
        value: role,
        label: roleLabelJa(role),
      })),
      isDisabled: isBlocked,
      onChange: (value) => MembersMessage.SelectedRole({ member, value }),
      placement: "InRow",
    }),
    buttonView(h, {
      label: "削除",
      type: "button",
      look: "ghostSmall",
      submission: Submission.Idle(),
      isBlocked,
      onClick: MembersMessage.ClickedRemove({ member }),
    }),
  ];
};

const memberRowView = (
  h: Html.H<MembersMessage>,
  state: ListState,
  member: Member,
): View.Element<MembersMessage> =>
  View.build(
    h.li
      .key(member.userId)
      .class(
        "flex items-center justify-between gap-3 rounded-md border border-border px-4 py-3 text-sm",
      ),
    [
      h.div
        .class("min-w-0")
        .children(
          h.p
            .class("truncate font-medium text-foreground")
            .children(
              member.label,
              isSelf(state.model, member) &&
                h.span.class("ml-2 text-xs text-muted-foreground").children("(自分)"),
            ),
          h.p.class("truncate text-xs text-muted-foreground").children(member.email),
        ),
      View.build(h.div.class("flex shrink-0 items-center gap-2"), [
        isOperatingOn(state.model, member) &&
          View.build(h.span.class("size-4 text-muted-foreground"), [spinnerView(h)]),
        operationsView(h, state, member),
      ]),
    ],
  );

const memberListView = (
  h: Html.H<MembersMessage>,
  state: ListState,
): View.Element<MembersMessage> => {
  const sectionView = (
    members: ReadonlyArray<Member>,
    failureAlert?: View.Element<MembersMessage>,
  ) =>
    View.build(h.section.attr("aria-label", "メンバー一覧"), [
      failureAlert,
      View.build(
        h.ul.attr("role", "list").class("space-y-2"),
        members.map((member) => memberRowView(h, state, member)),
      ),
    ]);
  return MemberList.match(state.model.list, {
    Loading: () => listLoadingStatusView(h, "読み込み中…"),
    Failed: ({ failure }) =>
      sectionView([], alertTextView(h, unavailableText(MEMBERS_UNAVAILABLE, failure))),
    Loaded: ({ members }) => sectionView(members),
  });
};

const removalDialogView = (
  h: Html.H<MembersMessage>,
  confirmation: MembersModel["confirmation"],
  isCompanyChanging: boolean,
): View.Node<MembersMessage> => {
  const isSubmitting = ConfirmationDialog.isSubmitting(confirmation);
  return ConfirmationDialog.view(h, confirmation, {
    key: "member-removal",
    title: "メンバーの削除",
    description: Option.match(ConfirmationDialog.contextOf(confirmation), {
      onNone: () => "",
      onSome: ({ target }) =>
        `${target.label} をこの事業所から削除します。このメンバーが他の事業所に所属していない場合、アカウントごと削除されます。`,
    }),
    body: [
      dialogFooterView(h, [
        buttonView(h, {
          label: "キャンセル",
          type: "button",
          look: "outlineInline",
          submission: Submission.Idle(),
          isBlocked: isSubmitting,
          onClick: MembersMessage.RequestedClose(),
        }),
        buttonView(h, {
          label: "削除する",
          type: "button",
          look: "destructive",
          submission: submissionWhile(isSubmitting),
          isBlocked: isCompanyChanging,
          onClick: MembersMessage.ClickedConfirmRemoval(),
        }),
      ]),
    ],
    onRequestClose: MembersMessage.RequestedClose(),
    onClosed: MembersMessage.SettledClose(),
  });
};

export const MembersNoDeps = Html.component({
  name: "Members",
  props: MembersPage.props,
  model: MembersModel,
  message: MembersMessage,
  events: MembersPage.events,
  reads: { operations: { provider: PageOperations, report: isOperating } },
}).make({
  init: ($) => {
    const opened = $.set({
      maybeSelfUserId: Option.none(),
      list: MemberList.Loading(),
      roleChange: RoleChange.Idle(),
      confirmation: ConfirmationDialog.init,
    });
    return Option.match(maybeCurrentMembership($.props.companyMemberships), {
      onNone: () => opened,
      onSome: ({ companyId }) =>
        opened.run(readSelfUserId, LoadMembers.make({ companyId, reload: MembersReload.Opened() })),
    });
  },
  update: {
    CompletedReadSelfUserId: ($, { maybeUserId }) =>
      $.evolve({ maybeSelfUserId: () => maybeUserId }),
    SucceededLoadMembers: ($, { reload, members }) =>
      settledReload(
        $.evolve({ list: () => MemberList.Loaded({ members }) }),
        reload,
        ({ tone, doneText }) => PageEvents.Notified({ tone, text: doneText }),
      ),
    FailedLoadMembers: ($, { reload, failure }) =>
      failure === "Unauthorized"
        ? $.emit(PageEvents.RequiredSignIn())
        : settledReload(
            $.evolve({
              list: (list) =>
                MemberList.guards.Loaded(list) ? list : MemberList.Failed({ failure }),
            }),
            reload,
            ({ actionText }) =>
              PageEvents.Notified({ tone: "Error", text: staleNoticeOf(actionText, failure) }),
          ),
    SelectedRole: ($, { member, value }) =>
      Option.match(maybeCurrentMembership($.props.companyMemberships), {
        onNone: () => $.model,
        onSome: ({ companyId, role: actorRole }) => {
          const role = assignableRolesOf(actorRole).find((assignable) => assignable === value);
          return role === undefined ||
            role === member.role ||
            isOperating($.model) ||
            $.reads.operations.isCompanyChanging
            ? $.model
            : $.evolve({ roleChange: () => RoleChange.Changing({ userId: member.userId }) }).run(
                ChangeRole.make({ companyId, member, role }),
              );
        },
      }),
    SucceededChangeRole: ($, { label, role }) =>
      isChangingRole($.model.roleChange)
        ? reloading($, $.props.companyMemberships, MembersReload.ChangedRole({ label, role }))
        : $.model,
    FailedChangeRole: ($, { failure }) => {
      const { roleChange } = $.model;
      if (!isChangingRole(roleChange)) {
        return $.model;
      }
      if (failure === "NotFound") {
        return reloading(
          $,
          $.props.companyMemberships,
          MembersReload.RoleChangeTargetGone({ userId: roleChange.userId }),
        );
      }
      return failure === "Unauthorized"
        ? $.emit(PageEvents.RequiredSignIn())
        : settledRoleChange(
            $,
            PageEvents.Notified({ tone: "Error", text: ROLE_CHANGE_FAILURE_MESSAGES[failure] }),
          );
    },
    ClickedRemove: ($, { member }) =>
      isOperating($.model)
        ? $.model
        : ConfirmationDialog.stepped(
            ConfirmationDialog.open($.model.confirmation, { target: member, draft: null }),
            (confirmation) => $.evolve({ confirmation }),
          ),
    RequestedClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.cancel($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    SettledClose: ($) =>
      ConfirmationDialog.stepped(ConfirmationDialog.settle($.model.confirmation), (confirmation) =>
        $.evolve({ confirmation }),
      ),
    ClickedConfirmRemoval: ($) =>
      Option.match(maybeCurrentMembership($.props.companyMemberships), {
        onNone: () => $.model,
        onSome: ({ companyId }) =>
          isChangingRole($.model.roleChange) || $.reads.operations.isCompanyChanging
            ? $.model
            : ConfirmationDialog.stepped(
                ConfirmationDialog.confirm($.model.confirmation, ({ target, draft }) =>
                  submit({
                    draft,
                    submitted: null,
                    commands: [RemoveMember.make({ companyId, userId: target.userId })],
                  }),
                ),
                (confirmation) => $.evolve({ confirmation }),
              ),
      }),
    SucceededRemoveMember: ($, { isAccountDeleted }) =>
      Option.getOrElse(
        ConfirmationDialog.whileSubmitting($.model.confirmation, () =>
          reloading($, $.props.companyMemberships, MembersReload.Removed({ isAccountDeleted })),
        ),
        () => $.model,
      ),
    FailedRemoveMember: ($, { failure }) =>
      Option.getOrElse(
        ConfirmationDialog.whileSubmitting($.model.confirmation, () => {
          if (failure === "NotFound") {
            return reloading($, $.props.companyMemberships, MembersReload.RemovalTargetGone());
          }
          return failure === "Unauthorized"
            ? $.emit(PageEvents.RequiredSignIn())
            : closedRemoval(
                $,
                PageEvents.Notified({ tone: "Error", text: REMOVAL_FAILURE_MESSAGES[failure] }),
                returnFocusToOpener,
              );
        }),
        () => $.model,
      ),
    NotifiedInvitations: ($, { tone, text }) => $.emit(PageEvents.Notified({ tone, text })),
    RequiredSignInInvitations: ($) => $.emit(PageEvents.RequiredSignIn()),
  },
  view: (h, model) => {
    const { isCompanyChanging } = h.reads.operations;
    return CompanyMemberships.match(h.props.companyMemberships, {
      NoCompany: () => listEmptyView(h, "事業所が見つかりません。"),
      Unavailable: ({ failure }) => unavailableView(h, failure),
      Unselected: () => unselectedView(h),
      Current: ({ current: { companyId, role: actorRole } }) =>
        View.build(h.div, [
          accountPageHeaderView(h, "メンバー", "事業所のメンバー一覧と招待"),
          memberListView(h, { actorRole, model, isCompanyChanging }),
          removalDialogView(h, model.confirmation, isCompanyChanging),
          canManage(actorRole) && [
            separatorView(h, "my-8"),
            MemberInvitations(h, {
              props: {
                companyId,
                assignableRoles: assignableRolesOf(actorRole),
                redirectSearch: h.props.search,
              },
              onEmit: {
                Notified: ({ tone, text }) => MembersMessage.NotifiedInvitations({ tone, text }),
                RequiredSignIn: () => MembersMessage.RequiredSignInInvitations(),
              },
            }),
          ],
        ]),
    });
  },
});

export const Members = MembersNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ReadSignedInUserId.layer,
      LoadMembers.layer,
      ChangeRole.layer,
      RemoveMember.layer,
    ),
  ),
);
