import { Array, Effect, Option, Schema } from "effect";
import { Command, Component, UiSchema, View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Building2 } from "lucide";

import { OrgCodeSchema } from "@core/company/company-contract";
import { orgCodeLabelJa } from "@core/company/org-code";
import { RoleSchema } from "@core/membership/membership-contract";
import { roleLabelJa } from "@core/membership/role-label";

import { staleNoticeOf, transportOutcomeTexts, unavailableText } from "../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  type TransportOutcome,
  UndistinguishedFailure,
} from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { iconView, spinnerView } from "../shared/ui/icon-view";
import { compactSelectView, type SelectOption } from "../shared/ui/select-view";
import { NoticeTone } from "../shared/ui/toast-view";
import { listEmptyView } from "./account-page-header-view";

const Membership = Schema.Struct({
  companyId: Schema.String,
  companyName: Schema.String,
  orgCode: OrgCodeSchema,
  role: RoleSchema,
});
export type Membership = typeof Membership.Type;

export const CompanyMemberships = UiSchema.TaggedEnum({
  Current: { current: Membership, memberships: Schema.Array(Membership) },
  Unselected: { memberships: Schema.Array(Membership) },
  NoCompany: {},
  Unavailable: { failure: UndistinguishedFailure },
});
export type CompanyMemberships = typeof CompanyMemberships.Type;

const COMPANY_UNAVAILABLE = "事業所の情報を取得できませんでした。";
const UNSELECTED_LABEL = "事業所を選択してください";

export const Switching = UiSchema.TaggedEnum({
  Idle: {},
  Switching: { companyId: Schema.String },
});

export const CurrentCompanyModel = Schema.Struct({
  state: CompanyMemberships,
  switching: Switching,
  refreshNumber: Schema.Int,
  appliedRefreshNumber: Schema.Int,
  pendingRefreshCount: Schema.Int,
});
export type CurrentCompanyModel = typeof CurrentCompanyModel.Type;

const SwitchCompanyFailure = contractFailure(["Forbidden", "Unauthorized"]);
const RefreshFailure = contractFailure(["Unauthorized"]);

export const RefreshTexts = Schema.Struct({
  maybeDoneText: Schema.Option(Schema.String),
  actionText: Schema.String,
});
export type RefreshTexts = typeof RefreshTexts.Type;

export const CurrentCompanyMessage = UiSchema.TaggedEnum({
  SucceededSwitchCompany: {},
  FailedSwitchCompany: { failure: SwitchCompanyFailure },
  SucceededRefreshCompanyState: {
    refreshNumber: Schema.Int,
    state: CompanyMemberships,
    maybeDoneText: Schema.Option(Schema.String),
  },
  FailedRefreshCompanyState: {
    refreshNumber: Schema.Int,
    failure: RefreshFailure,
    actionText: Schema.String,
  },
});
export type CurrentCompanyMessage = typeof CurrentCompanyMessage.Type;

export const CurrentCompanyOutcome = UiSchema.TaggedEnum({
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
  RefreshedCompanyState: { maybeDoneText: Schema.Option(Schema.String) },
  ChangedCurrentMembership: { maybeDoneText: Schema.Option(Schema.String) },
});
export type CurrentCompanyOutcome = typeof CurrentCompanyOutcome.Type;

const SWITCH_FAILED = "事業所を切り替えられませんでした。";

const SWITCH_FAILURE_TEXTS = { Forbidden: SWITCH_FAILED, ...transportOutcomeTexts(SWITCH_FAILED) };

const AFTER_SWITCH: RefreshTexts = {
  maybeDoneText: Option.none(),
  actionText: "事業所を切り替えました",
};

const parseCompanyState = (
  currentCompanyId: string | null,
  memberships: ReadonlyArray<Membership>,
): CompanyMemberships =>
  Option.match(
    Array.findFirst(memberships, (membership) => membership.companyId === currentCompanyId),
    {
      onSome: (current) => CompanyMemberships.Current({ current, memberships }),
      onNone: () =>
        Array.match(memberships, {
          onEmpty: () =>
            currentCompanyId === null
              ? CompanyMemberships.NoCompany()
              : CompanyMemberships.Unavailable({ failure: "Unexpected" }),
          onNonEmpty: () => CompanyMemberships.Unselected({ memberships }),
        }),
    },
  );

export const readCompanyState = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  const state = yield* client.account.memberships();
  return parseCompanyState(
    state.current_company_id,
    state.memberships.map((membership) => ({
      companyId: membership.company_id,
      companyName: membership.company_name,
      orgCode: membership.company_org_code,
      role: membership.role,
    })),
  );
});

const LoadCompanyStateFailure = contractFailure(["Unauthorized"]);

export const LoadCompanyStateOutcome = UiSchema.TaggedEnum({
  SucceededLoadCompanyState: { state: CompanyMemberships },
  FailedLoadCompanyState: { failure: LoadCompanyStateFailure },
});
export type LoadCompanyStateOutcome = typeof LoadCompanyStateOutcome.Type;

export class LoadCompanyState extends Command.Service<LoadCompanyState>()(
  "account/LoadCompanyState",
  { success: LoadCompanyStateOutcome },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        readCompanyState.pipe(
          Effect.provideService(SpaHttpClient, client),
          Effect.map((state) => LoadCompanyStateOutcome.SucceededLoadCompanyState({ state })),
          messageOnFailure({
            failure: LoadCompanyStateFailure,
            asUnexpected: [],
            toMessage: (failure) => LoadCompanyStateOutcome.FailedLoadCompanyState({ failure }),
          }),
        );
    }),
  );
}

export class SwitchCompany extends Command.Service<SwitchCompany>()("account/SwitchCompany", {
  args: { companyId: Schema.String },
  success: CurrentCompanyMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ companyId }) =>
        Effect.as(
          client.account.switchCompany({ payload: { company_id: companyId } }),
          CurrentCompanyMessage.SucceededSwitchCompany(),
        ).pipe(
          messageOnFailure({
            failure: SwitchCompanyFailure,
            asUnexpected: [],
            toMessage: (failure) => CurrentCompanyMessage.FailedSwitchCompany({ failure }),
          }),
        );
    }),
  );
}

export class RefreshCompanyState extends Command.Service<RefreshCompanyState>()(
  "account/RefreshCompanyState",
  {
    args: { refreshNumber: Schema.Int, texts: RefreshTexts },
    success: CurrentCompanyMessage,
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return ({ refreshNumber, texts }) =>
        readCompanyState.pipe(
          Effect.provideService(SpaHttpClient, client),
          Effect.map((state) =>
            CurrentCompanyMessage.SucceededRefreshCompanyState({
              refreshNumber,
              state,
              maybeDoneText: texts.maybeDoneText,
            }),
          ),
          messageOnFailure({
            failure: RefreshFailure,
            asUnexpected: [],
            toMessage: (failure) =>
              CurrentCompanyMessage.FailedRefreshCompanyState({
                refreshNumber,
                failure,
                actionText: texts.actionText,
              }),
          }),
        );
    }),
  );
}

export type CurrentCompanyCommand =
  | ReturnType<typeof SwitchCompany.make>
  | ReturnType<typeof RefreshCompanyState.make>;

export type CurrentCompanyTransition = Readonly<{
  company: CurrentCompanyModel;
  commands: ReadonlyArray<CurrentCompanyCommand>;
  maybeOutcome: Option.Option<CurrentCompanyOutcome>;
}>;

const NO_COMMANDS: ReadonlyArray<CurrentCompanyCommand> = [];

const unchanged = (company: CurrentCompanyModel): CurrentCompanyTransition => ({
  company,
  commands: NO_COMMANDS,
  maybeOutcome: Option.none(),
});

const issuing = (
  company: CurrentCompanyModel,
  command: CurrentCompanyCommand,
): CurrentCompanyTransition => ({ company, commands: [command], maybeOutcome: Option.none() });

const reporting = (
  company: CurrentCompanyModel,
  outcome: CurrentCompanyOutcome,
): CurrentCompanyTransition => ({
  company,
  commands: NO_COMMANDS,
  maybeOutcome: Option.some(outcome),
});

export const init = (state: CompanyMemberships): CurrentCompanyModel => ({
  state,
  switching: Switching.Idle(),
  refreshNumber: 0,
  appliedRefreshNumber: 0,
  pendingRefreshCount: 0,
});

export const maybeCurrentMembership = (state: CompanyMemberships): Option.Option<Membership> =>
  CompanyMemberships.match(state, {
    Current: ({ current }) => Option.some(current),
    Unselected: () => Option.none(),
    NoCompany: () => Option.none(),
    Unavailable: () => Option.none(),
  });

export const isCurrentCompany = (state: CompanyMemberships, companyId: string): boolean =>
  Option.exists(maybeCurrentMembership(state), (current) => current.companyId === companyId);

export const unavailableView = <M>(h: Html.H<M>, failure: TransportOutcome): View.Element<M> =>
  listEmptyView(h, unavailableText(COMPANY_UNAVAILABLE, failure));

export const unselectedView = <M>(h: Html.H<M>): View.Element<M> =>
  listEmptyView(h, UNSELECTED_LABEL);

export const membershipsOf = (state: CompanyMemberships): ReadonlyArray<Membership> =>
  CompanyMemberships.match(state, {
    Current: ({ memberships }) => memberships,
    Unselected: ({ memberships }) => memberships,
    NoCompany: () => [],
    Unavailable: () => [],
  });

export const pageMembershipKeyOf = (state: CompanyMemberships): string =>
  Option.match(maybeCurrentMembership(state), {
    onNone: () => "none",
    onSome: ({ companyId, role }) => `${companyId}:${role}`,
  });

export const isSwitching = (company: CurrentCompanyModel): boolean =>
  Switching.guards.Switching(company.switching);

export const isRefreshing = (company: CurrentCompanyModel): boolean =>
  company.pendingRefreshCount > 0;

export const isBusy = (company: CurrentCompanyModel): boolean =>
  isSwitching(company) || isRefreshing(company);

export const refresh = (
  company: CurrentCompanyModel,
  texts: RefreshTexts,
): CurrentCompanyTransition => {
  const requested = {
    ...company,
    refreshNumber: company.refreshNumber + 1,
    pendingRefreshCount: company.pendingRefreshCount + 1,
  };
  return issuing(
    requested,
    RefreshCompanyState.make({ refreshNumber: requested.refreshNumber, texts }),
  );
};

const replaceState = (
  company: CurrentCompanyModel,
  state: CompanyMemberships,
  maybeDoneText: Option.Option<string>,
): CurrentCompanyTransition =>
  reporting(
    { ...company, state },
    pageMembershipKeyOf(company.state) === pageMembershipKeyOf(state)
      ? CurrentCompanyOutcome.RefreshedCompanyState({ maybeDoneText })
      : CurrentCompanyOutcome.ChangedCurrentMembership({ maybeDoneText }),
  );

export const switchTo = (
  company: CurrentCompanyModel,
  companyId: string,
): CurrentCompanyTransition =>
  isSwitching(company) ||
  !Array.some(membershipsOf(company.state), (membership) => membership.companyId === companyId) ||
  isCurrentCompany(company.state, companyId)
    ? unchanged(company)
    : issuing(
        { ...company, switching: Switching.Switching({ companyId }) },
        SwitchCompany.make({ companyId }),
      );

const isLatestRefresh = (company: CurrentCompanyModel, refreshNumber: number) =>
  refreshNumber === company.refreshNumber;

const isNewerThanApplied = (company: CurrentCompanyModel, refreshNumber: number) =>
  refreshNumber > company.appliedRefreshNumber;

const settledRefresh = (company: CurrentCompanyModel): CurrentCompanyModel => ({
  ...company,
  pendingRefreshCount: company.pendingRefreshCount - 1,
});

const idle = (company: CurrentCompanyModel): CurrentCompanyModel => ({
  ...company,
  switching: Switching.Idle(),
});

export const update = (
  company: CurrentCompanyModel,
  message: CurrentCompanyMessage,
): CurrentCompanyTransition =>
  CurrentCompanyMessage.match(message, {
    SucceededSwitchCompany: () => refresh(idle(company), AFTER_SWITCH),
    FailedSwitchCompany: ({ failure }) =>
      reporting(
        idle(company),
        failure === "Unauthorized"
          ? CurrentCompanyOutcome.RequiredSignIn()
          : CurrentCompanyOutcome.Notified({ tone: "Error", text: SWITCH_FAILURE_TEXTS[failure] }),
      ),
    SucceededRefreshCompanyState: ({ refreshNumber, state, maybeDoneText }) =>
      isNewerThanApplied(company, refreshNumber)
        ? replaceState(
            { ...settledRefresh(company), appliedRefreshNumber: refreshNumber },
            state,
            maybeDoneText,
          )
        : reporting(
            settledRefresh(company),
            CurrentCompanyOutcome.RefreshedCompanyState({ maybeDoneText }),
          ),
    FailedRefreshCompanyState: ({ refreshNumber, failure, actionText }) =>
      isLatestRefresh(company, refreshNumber)
        ? reporting(
            settledRefresh(company),
            failure === "Unauthorized"
              ? CurrentCompanyOutcome.RequiredSignIn()
              : CurrentCompanyOutcome.Notified({
                  tone: "Error",
                  text: staleNoticeOf(actionText, failure),
                }),
          )
        : unchanged(settledRefresh(company)),
  });

type OutcomeHandlers<Step> = {
  readonly [Tag in CurrentCompanyOutcome["_tag"]]: (
    outcome: Extract<CurrentCompanyOutcome, { readonly _tag: Tag }>,
  ) => (step: Step) => Step;
};

type CommandRequirements = SwitchCompany | RefreshCompanyState;

export const stepped = <Model, Msg, Events, R, L>(
  transition: CurrentCompanyTransition,
  config: Readonly<{
    set: (company: CurrentCompanyModel) => Component.Step<Model, Msg, Events, R, L>;
    toMessage: (message: CurrentCompanyMessage) => Msg;
    outcomes: OutcomeHandlers<Component.Step<Model, Msg, Events, R | CommandRequirements, L>>;
  }>,
): Component.Step<Model, Msg, Events, R | CommandRequirements, L> => {
  const issued = config
    .set(transition.company)
    .run(...transition.commands.map((command) => Command.map(command, config.toMessage)));
  return Option.match(transition.maybeOutcome, {
    onNone: () => issued,
    onSome: (outcome) => CurrentCompanyOutcome.match(outcome, config.outcomes)(issued),
  });
};

const SWITCHER_ID = "current-company-switcher";

const membershipSummary = (membership: Membership): string =>
  `${orgCodeLabelJa(membership.orgCode)} ・ ${roleLabelJa(membership.role)}`;

const UNSELECTED_VALUE = "";

const CurrentCompanyViewMessage = UiSchema.TaggedEnum({
  ChangedCompanySelect: { companyId: Schema.String },
});

export const CurrentCompanyEvents = UiSchema.TaggedEnum({
  SelectedCompany: { companyId: Schema.String },
});

type ViewMessage = typeof CurrentCompanyViewMessage.Type;

type SwitcherSelection = Readonly<{
  value: string;
  title: string;
  options: ReadonlyArray<SelectOption>;
}>;

const selectionView = (
  h: Html.H<ViewMessage>,
  company: CurrentCompanyModel,
  selection: SwitcherSelection,
  isBlocked: boolean,
): View.Element<ViewMessage> =>
  View.build(h.div.class("mt-1.5 flex items-center gap-2"), [
    compactSelectView(h, {
      id: SWITCHER_ID,
      ariaLabel: "事業所を切り替え",
      ...selection,
      isDisabled: isSwitching(company) || isBlocked,
      onChange: (companyId) => CurrentCompanyViewMessage.ChangedCompanySelect({ companyId }),
    }),
    isSwitching(company)
      ? View.build(h.span.class("size-4 text-muted-foreground"), [spinnerView(h)])
      : undefined,
  ]);

const optionsOf = (memberships: ReadonlyArray<Membership>): ReadonlyArray<SelectOption> =>
  memberships.map((membership) => ({ value: membership.companyId, label: membership.companyName }));

const panelView = (
  h: Html.H<ViewMessage>,
  children: View.Children<ViewMessage, never>,
): View.Element<ViewMessage> =>
  View.build(h.div.class("mb-3 rounded-md border border-border bg-muted/40 p-3"), [
    View.build(
      h.div.class("flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-3.5"),
      [iconView(h, Building2), "現在の事業所"],
    ),
    children,
  ]);

const currentCompanyView = (
  h: Html.H<ViewMessage>,
  company: CurrentCompanyModel,
  isBlocked: boolean,
): View.Node<ViewMessage> =>
  CompanyMemberships.match(company.state, {
    NoCompany: () => View.text(""),
    Unavailable: () => View.text(""),
    Unselected: ({ memberships }) =>
      panelView(h, [
        selectionView(
          h,
          company,
          {
            value: UNSELECTED_VALUE,
            title: UNSELECTED_LABEL,
            options: [
              { value: UNSELECTED_VALUE, label: UNSELECTED_LABEL, isDisabled: true },
              ...optionsOf(memberships),
            ],
          },
          isBlocked,
        ),
      ]),
    Current: ({ current, memberships }) =>
      panelView(h, [
        memberships.length > 1
          ? selectionView(
              h,
              company,
              {
                value: current.companyId,
                title: current.companyName,
                options: optionsOf(memberships),
              },
              isBlocked,
            )
          : h.p.class("mt-1 text-sm font-medium text-foreground").children(current.companyName),
        h.p.class("mt-1 text-xs text-muted-foreground").children(membershipSummary(current)),
      ]),
  });

export const CurrentCompany = Html.component({
  name: "CurrentCompany",
  props: Schema.Struct({ company: CurrentCompanyModel, isBlocked: Schema.Boolean }),
  model: Schema.Null,
  message: CurrentCompanyViewMessage,
  events: CurrentCompanyEvents,
}).make({
  init: () => null,
  update: {
    ChangedCompanySelect: ($, { companyId }) =>
      $.props.isBlocked || isSwitching($.props.company)
        ? $.model
        : $.emit(CurrentCompanyEvents.SelectedCompany({ companyId })),
  },
  view: (h) => currentCompanyView(h, h.props.company, h.props.isBlocked),
});
