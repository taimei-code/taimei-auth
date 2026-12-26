import { Array, Effect, Option, Schema } from "effect";
import { Command, UiSchema, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { Building2 } from "lucide";

import { OrgCodeSchema } from "@core/company/company-contract";
import { orgCodeLabelJa } from "@core/company/org-code";
import { RoleSchema } from "@core/membership/membership-contract";
import { roleLabelJa } from "@core/membership/role-label";

import { transportOutcomeTexts, unavailableText } from "../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  type TransportOutcome,
  UndistinguishedFailure,
} from "../shared/spa-contract-failure";
import { SpaHttpClient } from "../shared/spa-http-client";
import { iconView, spinnerView } from "../shared/ui/icon-view";
import { compactSelectView, type SelectOption } from "../shared/ui/select-view";
import { listEmptyView } from "./account-page-header-view";

const Membership = Schema.Struct({
  companyId: Schema.String,
  companyName: Schema.String,
  companyLabel: Schema.String,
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

const SwitchCompanyFailure = contractFailure(["Forbidden"]);

export const RefreshTexts = Schema.Struct({
  maybeDoneText: Schema.Option(Schema.String),
  actionText: Schema.String,
});
export type RefreshTexts = typeof RefreshTexts.Type;

export const currentCompanyMessages = {
  SucceededLoadCompanyState: { state: CompanyMemberships },
  FailedLoadCompanyState: { failure: UndistinguishedFailure },
  SucceededSwitchCompany: {},
  FailedSwitchCompany: { failure: SwitchCompanyFailure },
  SucceededRefreshCompanyState: {
    refreshNumber: Schema.Int,
    state: CompanyMemberships,
    maybeDoneText: Schema.Option(Schema.String),
  },
  FailedRefreshCompanyState: {
    refreshNumber: Schema.Int,
    failure: UndistinguishedFailure,
    texts: RefreshTexts,
  },
} as const;

const CurrentCompanyMessage = UiSchema.TaggedEnum(currentCompanyMessages);

const SWITCH_FAILED = "事業所を切り替えられませんでした。";

export const SWITCH_FAILURE_TEXTS = {
  Forbidden: SWITCH_FAILED,
  ...transportOutcomeTexts(SWITCH_FAILED),
};

export const AFTER_SWITCH: RefreshTexts = {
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

const ID_DIGITS_IN_LABEL = 6;

const companyLabelAmong =
  (companies: ReadonlyArray<Readonly<{ companyName: string }>>) =>
  ({ companyId, companyName }: Readonly<{ companyId: string; companyName: string }>) =>
    companies.filter((other) => other.companyName === companyName).length > 1
      ? `${companyName} (ID の末尾 ${companyId.slice(-ID_DIGITS_IN_LABEL)})`
      : companyName;

const readCompanyState = Effect.gen(function* () {
  const client = yield* SpaHttpClient;
  const state = yield* client.account.memberships();
  const companyLabelOf = companyLabelAmong(state.memberships);
  return parseCompanyState(
    state.currentCompanyId,
    state.memberships.map((membership) => ({
      companyId: membership.companyId,
      companyName: membership.companyName,
      companyLabel: companyLabelOf(membership),
      orgCode: membership.companyOrgCode,
      role: membership.role,
    })),
  );
});

export class LoadCompanyState extends Command.Service<LoadCompanyState>()(
  "account/LoadCompanyState",
  { success: CurrentCompanyMessage },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      return () =>
        readCompanyState.pipe(
          Effect.provideService(SpaHttpClient, client),
          Effect.map((state) => CurrentCompanyMessage.SucceededLoadCompanyState({ state })),
          messageOnFailure({
            failure: UndistinguishedFailure,
            toMessage: (failure) => CurrentCompanyMessage.FailedLoadCompanyState({ failure }),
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
          client.account.switchCompany({ payload: { companyId } }),
          CurrentCompanyMessage.SucceededSwitchCompany(),
        ).pipe(
          messageOnFailure({
            failure: SwitchCompanyFailure,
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
            failure: UndistinguishedFailure,
            toMessage: (failure) =>
              CurrentCompanyMessage.FailedRefreshCompanyState({
                refreshNumber,
                failure,
                texts,
              }),
          }),
        );
    }),
  );
}

export const init = (state: CompanyMemberships): CurrentCompanyModel => ({
  state,
  switching: Switching.Idle(),
  refreshNumber: 0,
  appliedRefreshNumber: 0,
  pendingRefreshCount: 0,
});

export const maybeCurrentMembership = (state: CompanyMemberships): Option.Option<Membership> =>
  CompanyMemberships.guards.Current(state) ? Option.some(state.current) : Option.none();

export const isCurrentCompany = (state: CompanyMemberships, companyId: string): boolean =>
  Option.exists(maybeCurrentMembership(state), (current) => current.companyId === companyId);

export const unavailableView = <M>(h: Html.H<M>, failure: TransportOutcome): View.Element<M> =>
  listEmptyView(h, unavailableText(COMPANY_UNAVAILABLE, failure));

export const unselectedView = <M>(h: Html.H<M>): View.Element<M> =>
  listEmptyView(h, UNSELECTED_LABEL);

export const membershipsOf = (state: CompanyMemberships): ReadonlyArray<Membership> =>
  CompanyMemberships.guards.Current(state) || CompanyMemberships.guards.Unselected(state)
    ? state.memberships
    : [];

export const pageMembershipKeyOf = (state: CompanyMemberships): string =>
  Option.match(maybeCurrentMembership(state), {
    onNone: () => "none",
    onSome: ({ companyId, role }) => `${companyId}:${role}`,
  });

const isSwitching = (company: CurrentCompanyModel): boolean =>
  Switching.guards.Switching(company.switching);

export const isBusy = (company: CurrentCompanyModel): boolean =>
  isSwitching(company) || company.pendingRefreshCount > 0;

export const canSwitchTo = (company: CurrentCompanyModel, companyId: string): boolean =>
  !isSwitching(company) &&
  !isCurrentCompany(company.state, companyId) &&
  membershipsOf(company.state).some((membership) => membership.companyId === companyId);

export const switching = (
  company: CurrentCompanyModel,
  companyId: string,
): CurrentCompanyModel => ({
  ...company,
  switching: Switching.Switching({ companyId }),
});

export const switchSettled = (company: CurrentCompanyModel): CurrentCompanyModel => ({
  ...company,
  switching: Switching.Idle(),
});

export const refreshRequested = (company: CurrentCompanyModel): CurrentCompanyModel => ({
  ...company,
  refreshNumber: company.refreshNumber + 1,
  pendingRefreshCount: company.pendingRefreshCount + 1,
});

export const refreshSettled = (company: CurrentCompanyModel): CurrentCompanyModel => ({
  ...company,
  pendingRefreshCount: company.pendingRefreshCount - 1,
});

export const isShownStateUpToNewerRefresh = (
  company: CurrentCompanyModel,
  refreshNumber: number,
): boolean =>
  company.appliedRefreshNumber > refreshNumber ||
  (company.refreshNumber > refreshNumber && company.pendingRefreshCount > 0);

export const refreshed = (
  company: CurrentCompanyModel,
  refreshNumber: number,
  state: CompanyMemberships,
): CurrentCompanyModel => {
  const settled = refreshSettled(company);
  return refreshNumber > company.appliedRefreshNumber
    ? { ...settled, appliedRefreshNumber: refreshNumber, state }
    : settled;
};

const SWITCHER_ID = "current-company-switcher";

const membershipSummary = (membership: Membership): string =>
  `${orgCodeLabelJa(membership.orgCode)} ・ ${roleLabelJa(membership.role)}`;

const UNSELECTED_VALUE = "";

type SwitcherConfig<M> = Readonly<{
  company: CurrentCompanyModel;
  isBlocked: boolean;
  onSelect: (companyId: string) => M;
}>;

type SwitcherSelection = Readonly<{
  value: string;
  title: string;
  options: ReadonlyArray<SelectOption>;
}>;

const selectionView = <M>(
  h: Html.H<M>,
  { company, isBlocked, onSelect }: SwitcherConfig<M>,
  selection: SwitcherSelection,
): View.Element<M> =>
  View.build(h.div.class("mt-1.5 flex items-center gap-2"), [
    compactSelectView(h, {
      id: SWITCHER_ID,
      ariaLabel: "事業所を切り替え",
      ...selection,
      isDisabled: isSwitching(company) || isBlocked,
      onChange: onSelect,
    }),
    isSwitching(company)
      ? View.build(h.span.class("size-4 text-muted-foreground"), [spinnerView(h)])
      : undefined,
  ]);

const optionsOf = (memberships: ReadonlyArray<Membership>): ReadonlyArray<SelectOption> =>
  memberships.map((membership) => ({
    value: membership.companyId,
    label: membership.companyLabel,
  }));

const panelView = <M>(h: Html.H<M>, children: View.Children<M, never>): View.Element<M> =>
  View.build(h.div.class("mb-3 rounded-md border border-border bg-muted/40 p-3"), [
    View.build(
      h.div.class("flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-3.5"),
      [iconView(h, Building2), "現在の事業所"],
    ),
    children,
  ]);

export const currentCompanyView = <M>(h: Html.H<M>, config: SwitcherConfig<M>): View.Node<M> =>
  CompanyMemberships.match(config.company.state, {
    NoCompany: () => View.text(""),
    Unavailable: () => View.text(""),
    Unselected: ({ memberships }) =>
      panelView(h, [
        selectionView(h, config, {
          value: UNSELECTED_VALUE,
          title: UNSELECTED_LABEL,
          options: [
            { value: UNSELECTED_VALUE, label: UNSELECTED_LABEL, isDisabled: true },
            ...optionsOf(memberships),
          ],
        }),
      ]),
    Current: ({ current, memberships }) =>
      panelView(h, [
        memberships.length > 1
          ? selectionView(h, config, {
              value: current.companyId,
              title: current.companyLabel,
              options: optionsOf(memberships),
            })
          : h.p.class("mt-1 text-sm font-medium text-foreground").children(current.companyName),
        current.companyLabel !== current.companyName &&
          h.p.class("mt-1 break-words text-xs text-foreground").children(current.companyLabel),
        h.p.class("mt-1 text-xs text-muted-foreground").children(membershipSummary(current)),
      ]),
  });
