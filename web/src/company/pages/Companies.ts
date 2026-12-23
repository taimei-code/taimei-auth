import { Effect, Layer, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check } from "lucide";

import { orgCodeLabelJa } from "@core/company/org-code";
import { roleLabelJa } from "@core/membership/role-label";

import { pageTitleView, separatorView } from "../../account/account-page-header-view";
import { CompanyChangedSignal } from "../../account/company-changed-signal";
import {
  CompanyMemberships,
  isCurrentCompany,
  type Membership,
  membershipsOf,
  type RefreshTexts,
  Switching,
  unavailableView,
} from "../../account/current-company";
import { OwnAccountDeletedSignal } from "../../account/own-account-deleted-signal";
import { CompaniesPage, CompaniesPageEvents } from "../../account/page-contracts";
import { PageOperations } from "../../account/page-operations";
import { readSignedInUserId } from "../../auth/sign-in-client";
import { OwnershipTransfer } from "../../membership/ownership-transfer";
import { transportOutcomeTexts } from "../../shared/failure-message";
import { contractFailure, messageOnFailure } from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { Submission, submissionWhile } from "../../shared/submission";
import { ACCOUNT_PAGE_TITLE_ID } from "../../shared/ui/account-page-title-id";
import { buttonView } from "../../shared/ui/button-view";
import { focusTarget } from "../../shared/ui/focus-target";
import { iconView } from "../../shared/ui/icon-view";
import { CompanyAddition } from "../add-company";

const Leaving = UiSchema.TaggedEnum({
  Idle: {},
  Leaving: {},
  RefusedAsSoleOwner: { companyId: Schema.String },
});

const CompaniesModel = Schema.Struct({
  maybeSelfUserId: Schema.Option(Schema.String),
  leaving: Leaving,
});
type CompaniesModel = typeof CompaniesModel.Type;

const LeaveCompanyFailure = contractFailure(["LastOwner", "Unauthorized"]);

export const CompaniesMessage = UiSchema.TaggedEnum({
  CompletedReadSignedInUserId: { maybeUserId: Schema.Option(Schema.String) },
  ClickedSwitchCompany: { companyId: Schema.String },
  ClickedLeaveCompany: { companyId: Schema.String, companyName: Schema.String },
  SucceededLeaveCompany: { companyName: Schema.String },
  FailedLeaveCompany: { companyId: Schema.String, failure: LeaveCompanyFailure },
  AddedCompany: { companyName: Schema.String },
  TransferredOwnership: { memberLabel: Schema.String },
  RequiredSignInDialog: {},
});
type CompaniesMessage = typeof CompaniesMessage.Type;

const LEAVE_FAILURE_TEXTS = transportOutcomeTexts("事業所から抜けられませんでした。");

const SOLE_OWNER_CANNOT_LEAVE =
  "唯一のオーナーは事業所から抜けられません。先にオーナーを委譲してください。";

export class ReadSignedInUserId extends Command.Service<ReadSignedInUserId>()(
  "company/ReadSignedInUserId",
  { success: CompaniesMessage },
) {
  static readonly layer = this.toLayer(() =>
    readSignedInUserId.pipe(
      Effect.catchTag("UnknownError", () => Effect.succeed(Option.none<string>())),
      Effect.map((maybeUserId) => CompaniesMessage.CompletedReadSignedInUserId({ maybeUserId })),
    ),
  );
}

export class LeaveCompany extends Command.Service<LeaveCompany>()("company/LeaveCompany", {
  args: { companyId: Schema.String, companyName: Schema.String, selfUserId: Schema.String },
  success: Schema.Union([CompaniesMessage, Component.Noop]),
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      const accountDeleted = yield* OwnAccountDeletedSignal;
      const companyChanged = yield* CompanyChangedSignal;
      return ({ companyId, companyName, selfUserId }) =>
        companyChanged
          .raisedIfPageLeft(
            accountDeleted.raisedAfter(
              client.membership.remove({ params: { companyId, targetUserId: selfUserId } }),
              ({ account_deleted }) => account_deleted,
            ),
            ({ account_deleted }) => !account_deleted,
          )
          .pipe(
            Effect.map(({ account_deleted }) =>
              account_deleted
                ? Component.noop
                : CompaniesMessage.SucceededLeaveCompany({ companyName }),
            ),
            messageOnFailure({
              failure: LeaveCompanyFailure,
              asUnexpected: ["Forbidden", "NotFound"],
              toMessage: (failure) => CompaniesMessage.FailedLeaveCompany({ companyId, failure }),
            }),
          );
    }),
  );
}

const focusPageTitle = focusTarget(ACCOUNT_PAGE_TITLE_ID);

const updatedCompanyState = (doneText: string, actionText: string) => {
  const texts: RefreshTexts = { maybeDoneText: Option.some(doneText), actionText };
  return CompaniesPageEvents.UpdatedCompanyState({ texts });
};

type RowsState = Readonly<{
  companyMemberships: CompanyMemberships;
  switching: typeof Switching.Type;
  model: CompaniesModel;
  isCompanyChanging: boolean;
  isPageOperating: boolean;
}>;

const switchButtonView = (
  h: Html.H<CompaniesMessage>,
  { companyId }: Membership,
  state: RowsState,
): View.Element<CompaniesMessage> =>
  buttonView(h, {
    label: "切替",
    type: "button",
    look: "outlineSmall",
    submission: submissionWhile(
      Switching.guards.Switching(state.switching) && state.switching.companyId === companyId,
    ),
    isBlocked: state.isPageOperating || state.isCompanyChanging,
    onClick: CompaniesMessage.ClickedSwitchCompany({ companyId }),
  });

const leaveButtonView = (
  h: Html.H<CompaniesMessage>,
  { companyId, companyName }: Membership,
  state: RowsState,
): View.Element<CompaniesMessage> =>
  buttonView(h, {
    label: "抜ける",
    type: "button",
    look: "ghostSmall",
    submission: Submission.Idle(),
    isBlocked:
      Leaving.guards.Leaving(state.model.leaving) ||
      state.isCompanyChanging ||
      Option.isNone(state.model.maybeSelfUserId),
    onClick: CompaniesMessage.ClickedLeaveCompany({ companyId, companyName }),
  });

const companyRowView = (h: Html.H<CompaniesMessage>, membership: Membership, state: RowsState) => {
  const { companyId, companyName, role, orgCode } = membership;
  const isCurrent = isCurrentCompany(state.companyMemberships, companyId);
  const isRefused =
    Leaving.guards.RefusedAsSoleOwner(state.model.leaving) &&
    state.model.leaving.companyId === companyId;
  return View.build(
    h.div
      .key(companyId)
      .class("flex items-center justify-between rounded-md border border-border px-4 py-3 text-sm"),
    [
      h.div.children(
        h.p
          .class("flex items-center gap-2 font-medium text-foreground")
          .children(
            companyName,
            isCurrent &&
              h.span
                .class("inline-flex items-center gap-1 text-xs text-primary [&_svg]:size-3")
                .children(iconView(h, Check), "選択中"),
          ),
        h.p
          .class("text-xs text-muted-foreground")
          .children(`${roleLabelJa(role)} ・ ${orgCodeLabelJa(orgCode)}`),
      ),
      View.build(h.div.class("flex items-center gap-2"), [
        !isCurrent && switchButtonView(h, membership, state),
        !isRefused && leaveButtonView(h, membership, state),
        Option.match(state.model.maybeSelfUserId, {
          onNone: () => undefined,
          onSome: (selfUserId) =>
            OwnershipTransfer(h, {
              key: companyId,
              props: { companyId, companyName, selfUserId, showsOpener: isRefused },
              onEmit: {
                TransferredOwnership: ({ memberLabel }) =>
                  CompaniesMessage.TransferredOwnership({ memberLabel }),
                RequiredSignIn: () => CompaniesMessage.RequiredSignInDialog(),
              },
            }),
        }),
      ]),
    ],
  );
};

const companyRowsView = (h: Html.H<CompaniesMessage>, state: RowsState) =>
  View.build(
    h.div.class("space-y-2"),
    membershipsOf(state.companyMemberships).map((membership) =>
      companyRowView(h, membership, state),
    ),
  );

export const CompaniesNoDeps = Html.component({
  name: "Companies",
  props: CompaniesPage.props,
  model: CompaniesModel,
  message: CompaniesMessage,
  events: CompaniesPage.events,
  reads: {
    operations: {
      provider: PageOperations,
      report: ({ leaving }: CompaniesModel) => Leaving.guards.Leaving(leaving),
    },
  },
}).make({
  init: ($) =>
    $.set({ maybeSelfUserId: Option.none(), leaving: Leaving.Idle() }).run(
      ReadSignedInUserId.make(),
      ...($.props.focusesTitle ? [focusPageTitle] : []),
    ),
  update: {
    CompletedReadSignedInUserId: ($, { maybeUserId }) =>
      $.evolve({ maybeSelfUserId: () => maybeUserId }),
    ClickedSwitchCompany: ($, { companyId }) =>
      Leaving.guards.Leaving($.model.leaving)
        ? $.model
        : $.emit(CompaniesPageEvents.SelectedCompany({ companyId })),
    ClickedLeaveCompany: ($, { companyId, companyName }) =>
      Option.match($.model.maybeSelfUserId, {
        onNone: () => $.model,
        onSome: (selfUserId) =>
          $.reads.operations.isCompanyChanging || Leaving.guards.Leaving($.model.leaving)
            ? $.model
            : $.evolve({ leaving: () => Leaving.Leaving() }).run(
                LeaveCompany.make({ companyId, companyName, selfUserId }),
              ),
      }),
    SucceededLeaveCompany: ($, { companyName }) =>
      Leaving.guards.Leaving($.model.leaving)
        ? $.evolve({ leaving: () => Leaving.Idle() }).emit(
            updatedCompanyState(`「${companyName}」から抜けました。`, "事業所から抜けました"),
          )
        : $.model,
    FailedLeaveCompany: ($, { companyId, failure }) => {
      if (!Leaving.guards.Leaving($.model.leaving)) {
        return $.model;
      }
      if (failure === "LastOwner") {
        return $.evolve({ leaving: () => Leaving.RefusedAsSoleOwner({ companyId }) });
      }
      return $.evolve({ leaving: () => Leaving.Idle() }).emit(
        failure === "Unauthorized"
          ? CompaniesPageEvents.RequiredSignIn()
          : CompaniesPageEvents.Notified({ tone: "Error", text: LEAVE_FAILURE_TEXTS[failure] }),
      );
    },
    AddedCompany: ($, { companyName }) =>
      $.emit(
        updatedCompanyState(
          `「${companyName}」を作成し、現在の事業所に切り替えました。`,
          "事業所を作成しました",
        ),
      ),
    TransferredOwnership: ($, { memberLabel }) =>
      $.evolve({
        leaving: (leaving) =>
          Leaving.guards.RefusedAsSoleOwner(leaving) ? Leaving.Idle() : leaving,
      })
        .run(focusPageTitle)
        .emit(
          updatedCompanyState(
            `${memberLabel} にオーナーを委譲しました。`,
            "オーナーを委譲しました",
          ),
        ),
    RequiredSignInDialog: ($) => $.emit(CompaniesPageEvents.RequiredSignIn()),
  },
  view: (h, model) => {
    const { companyMemberships, switching } = h.props;
    const rows = () =>
      companyRowsView(h, {
        companyMemberships,
        switching,
        model,
        isCompanyChanging: h.reads.operations.isCompanyChanging,
        isPageOperating: h.reads.operations.isPageOperating,
      });
    return View.build(h.div, [
      View.build(h.div.class("flex items-start justify-between gap-4"), [
        pageTitleView(h, "所属事業所", "所属する事業所の一覧と切り替え"),
        CompanyAddition(h, {
          onEmit: {
            AddedCompany: ({ companyName }) => CompaniesMessage.AddedCompany({ companyName }),
            RequiredSignIn: () => CompaniesMessage.RequiredSignInDialog(),
          },
        }),
      ]),
      separatorView(h, "my-6"),
      CompanyMemberships.match(companyMemberships, {
        Unavailable: ({ failure }) => unavailableView(h, failure),
        NoCompany: () => undefined,
        Current: rows,
        Unselected: rows,
      }),
      Leaving.guards.RefusedAsSoleOwner(model.leaving) &&
        h.p
          .attr("role", "alert")
          .class("mt-4 text-sm text-destructive")
          .children(SOLE_OWNER_CANNOT_LEAVE),
    ]);
  },
});

export const Companies = CompaniesNoDeps.pipe(
  Component.provide(Layer.mergeAll(ReadSignedInUserId.layer, LeaveCompany.layer)),
);
