import { Array, Effect, Equivalence, Number, Option, Schema, String } from "effect";
import { Command, Submodel, type Update } from "foldkit";
import type { Html, HtmlBuilder } from "foldkit/html";
import { defineMessageUnion } from "foldkit/message";
import { defineTaggedUnion } from "foldkit/schema";
import { modifyFields } from "foldkit/struct";
import { Building2 } from "lucide";

import { OrgCodeSchema } from "@core/company/company-contract";
import { orgCodeLabelJa } from "@core/company/org-code";
import { RoleSchema } from "@core/membership/membership-contract";
import { roleLabelJa } from "@core/membership/role-label";

import {
  staleNoticeOf,
  transportOutcomeTexts,
  unavailableText,
} from "../../shared/failure-message";
import {
  contractFailure,
  messageOnFailure,
  type TransportOutcome,
  UndistinguishedFailure,
} from "../../shared/spa-contract-failure";
import { SpaHttpClient } from "../../shared/spa-http-client";
import { listEmptyView } from "./account-page-header-view";
import { iconView, spinnerView } from "../../shared/foldkit/ui/icon-view";
import { compactSelectView, type SelectOption } from "../../shared/foldkit/ui/select-view";
import { NoticeTone } from "../../shared/foldkit/ui/toast-view";

export const Membership = Schema.Struct({
  companyId: Schema.String,
  companyName: Schema.String,
  orgCode: OrgCodeSchema,
  role: RoleSchema,
});
export type Membership = typeof Membership.Type;

export const CompanyMemberships = defineTaggedUnion({
  Current: { current: Membership, memberships: Schema.Array(Membership) },
  Unselected: { memberships: Schema.Array(Membership) },
  NoCompany: {},
  Unavailable: { failure: UndistinguishedFailure },
});
export type CompanyMemberships = typeof CompanyMemberships.Type;

const COMPANY_UNAVAILABLE = "事業所の情報を取得できませんでした。";
const UNSELECTED_LABEL = "事業所を選択してください";

export const Switching = defineTaggedUnion({
  Idle: {},
  Switching: { companyId: Schema.String },
});

export const Model = Schema.Struct({
  state: CompanyMemberships,
  switching: Switching,
  refreshNumber: Schema.Int,
  appliedRefreshNumber: Schema.Int,
  pendingRefreshCount: Schema.Int,
});
export type Model = typeof Model.Type;

const SwitchCompanyFailure = contractFailure(["Forbidden", "Unauthorized"]);
const RefreshFailure = contractFailure(["Unauthorized"]);

export const Message = defineMessageUnion({
  SelectedCompany: { companyId: Schema.String },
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
export type Message = typeof Message.Type;

export const OutMessage = defineMessageUnion({
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
  RefreshedCompanyState: { maybeDoneText: Schema.Option(Schema.String) },
  ChangedCurrentMembership: { maybeDoneText: Schema.Option(Schema.String) },
});
export type OutMessage = typeof OutMessage.Type;

export const RefreshTexts = Schema.Struct({
  maybeDoneText: Schema.Option(Schema.String),
  actionText: Schema.String,
});
export type RefreshTexts = typeof RefreshTexts.Type;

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

export const SwitchCompany = Command.define("SwitchCompany", {
  args: { companyId: Schema.String },
  messages: [Message.SucceededSwitchCompany, Message.FailedSwitchCompany],
  execute: ({ companyId }) =>
    Effect.gen(function* () {
      const client = yield* SpaHttpClient;
      yield* client.account.switchCompany({ payload: { company_id: companyId } });
      return Message.SucceededSwitchCompany();
    }).pipe(
      messageOnFailure({
        failure: SwitchCompanyFailure,
        asUnexpected: [],
        toMessage: (failure) => Message.FailedSwitchCompany({ failure }),
      }),
    ),
});

export const RefreshCompanyState = Command.define("RefreshCompanyState", {
  args: { refreshNumber: Schema.Int, texts: RefreshTexts },
  messages: [Message.SucceededRefreshCompanyState, Message.FailedRefreshCompanyState],
  execute: ({ refreshNumber, texts }) =>
    readCompanyState.pipe(
      Effect.map((state) =>
        Message.SucceededRefreshCompanyState({
          refreshNumber,
          state,
          maybeDoneText: texts.maybeDoneText,
        }),
      ),
      messageOnFailure({
        failure: RefreshFailure,
        asUnexpected: [],
        toMessage: (failure) =>
          Message.FailedRefreshCompanyState({
            refreshNumber,
            failure,
            actionText: texts.actionText,
          }),
      }),
    ),
});

export const init = (state: CompanyMemberships): Model => ({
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

export const unavailableView = <Message>(
  failure: TransportOutcome,
  h: HtmlBuilder<Message>,
): Html => listEmptyView(unavailableText(COMPANY_UNAVAILABLE, failure), h);

export const unselectedView = <Message>(h: HtmlBuilder<Message>): Html =>
  listEmptyView(UNSELECTED_LABEL, h);

export const membershipsOf = (state: CompanyMemberships): ReadonlyArray<Membership> =>
  CompanyMemberships.match(state, {
    Current: ({ memberships }) => memberships,
    Unselected: ({ memberships }) => memberships,
    NoCompany: () => [],
    Unavailable: () => [],
  });

const isSamePageMembership = Option.makeEquivalence(
  Equivalence.Struct({ companyId: String.Equivalence, role: String.Equivalence }),
);

export const isSwitching = (model: Model): boolean => Switching.guards.Switching(model.switching);

export const isRefreshing = (model: Model): boolean => model.pendingRefreshCount > 0;

export const isBusy = (model: Model): boolean => isSwitching(model) || isRefreshing(model);

type UpdateReturn = Update.ReturnWithOutMessage<Model, Message, OutMessage, SpaHttpClient>;

export const refresh = (model: Model, texts: RefreshTexts): UpdateReturn => {
  const requested = modifyFields(model, {
    refreshNumber: Number.increment,
    pendingRefreshCount: Number.increment,
  });
  return {
    model: requested,
    commands: [RefreshCompanyState({ refreshNumber: requested.refreshNumber, texts })],
  };
};

const replaceState = (
  model: Model,
  state: CompanyMemberships,
  maybeDoneText: Option.Option<string>,
): UpdateReturn => ({
  model: modifyFields(model, { state: () => state }),
  outMessage: isSamePageMembership(
    maybeCurrentMembership(model.state),
    maybeCurrentMembership(state),
  )
    ? OutMessage.RefreshedCompanyState({ maybeDoneText })
    : OutMessage.ChangedCurrentMembership({ maybeDoneText }),
});

export const switchTo = (model: Model, companyId: string): UpdateReturn =>
  isSwitching(model) ||
  !Array.some(membershipsOf(model.state), (membership) => membership.companyId === companyId) ||
  isCurrentCompany(model.state, companyId)
    ? { model }
    : {
        model: modifyFields(model, { switching: () => Switching.Switching({ companyId }) }),
        commands: [SwitchCompany({ companyId })],
      };

const isLatestRefresh = (model: Model, refreshNumber: number) =>
  refreshNumber === model.refreshNumber;

const isNewerThanApplied = (model: Model, refreshNumber: number) =>
  refreshNumber > model.appliedRefreshNumber;

const decrementPendingRefresh = (model: Model): Model =>
  modifyFields(model, { pendingRefreshCount: Number.decrement });

export const update = (model: Model, message: Message) =>
  Message.match<UpdateReturn>(message, {
    SelectedCompany: ({ companyId }) => switchTo(model, companyId),
    SucceededSwitchCompany: () =>
      refresh(modifyFields(model, { switching: () => Switching.Idle() }), AFTER_SWITCH),
    FailedSwitchCompany: ({ failure }) => ({
      model: modifyFields(model, { switching: () => Switching.Idle() }),
      outMessage:
        failure === "Unauthorized"
          ? OutMessage.RequiredSignIn()
          : OutMessage.Notified({ tone: "Error", text: SWITCH_FAILURE_TEXTS[failure] }),
    }),
    SucceededRefreshCompanyState: ({ refreshNumber, state, maybeDoneText }) =>
      isNewerThanApplied(model, refreshNumber)
        ? replaceState(
            modifyFields(model, {
              appliedRefreshNumber: () => refreshNumber,
              pendingRefreshCount: Number.decrement,
            }),
            state,
            maybeDoneText,
          )
        : {
            model: decrementPendingRefresh(model),
            outMessage: OutMessage.RefreshedCompanyState({ maybeDoneText }),
          },
    FailedRefreshCompanyState: ({ refreshNumber, failure, actionText }) =>
      !isLatestRefresh(model, refreshNumber)
        ? { model: decrementPendingRefresh(model) }
        : {
            model: decrementPendingRefresh(model),
            outMessage:
              failure === "Unauthorized"
                ? OutMessage.RequiredSignIn()
                : OutMessage.Notified({ tone: "Error", text: staleNoticeOf(actionText, failure) }),
          },
  });

const SWITCHER_ID = "current-company-switcher";

const membershipSummary = (membership: Membership): string =>
  `${orgCodeLabelJa(membership.orgCode)} ・ ${roleLabelJa(membership.role)}`;

type ViewInputs = Readonly<{ isBlocked: boolean }>;

const UNSELECTED_VALUE = "";

type SwitcherSelection = Readonly<{
  value: string;
  title: string;
  options: ReadonlyArray<SelectOption>;
}>;

const selectionView = (
  model: Model,
  selection: SwitcherSelection,
  isBlocked: boolean,
  h: HtmlBuilder<Message>,
): Html =>
  h.div(
    [h.Class("mt-1.5 flex items-center gap-2")],
    [
      compactSelectView(
        {
          id: SWITCHER_ID,
          ariaLabel: "事業所を切り替え",
          ...selection,
          isDisabled: isSwitching(model) || isBlocked,
          onChange: (companyId) => Message.SelectedCompany({ companyId }),
        },
        h,
      ),
      ...(isSwitching(model)
        ? [h.span([h.Class("size-4 text-muted-foreground")], [spinnerView(h)])]
        : []),
    ],
  );

const optionsOf = (memberships: ReadonlyArray<Membership>): ReadonlyArray<SelectOption> =>
  memberships.map((membership) => ({ value: membership.companyId, label: membership.companyName }));

const panelView = (children: ReadonlyArray<Html>, h: HtmlBuilder<Message>): Html =>
  h.div(
    [h.Class("mb-3 rounded-md border border-border bg-muted/40 p-3")],
    [
      h.div(
        [h.Class("flex items-center gap-2 text-xs text-muted-foreground [&_svg]:size-3.5")],
        [iconView(Building2, h), "現在の事業所"],
      ),
      ...children,
    ],
  );

export const view = Submodel.defineView<Model, Message, ViewInputs>((model, { isBlocked }, h) =>
  CompanyMemberships.match(model.state, {
    NoCompany: () => h.empty,
    Unavailable: () => h.empty,
    Unselected: ({ memberships }) =>
      panelView(
        [
          selectionView(
            model,
            {
              value: UNSELECTED_VALUE,
              title: UNSELECTED_LABEL,
              options: [
                { value: UNSELECTED_VALUE, label: UNSELECTED_LABEL, isDisabled: true },
                ...optionsOf(memberships),
              ],
            },
            isBlocked,
            h,
          ),
        ],
        h,
      ),
    Current: ({ current, memberships }) =>
      panelView(
        [
          Array.match(Array.drop(memberships, 1), {
            onEmpty: () =>
              h.p([h.Class("mt-1 text-sm font-medium text-foreground")], [current.companyName]),
            onNonEmpty: () =>
              selectionView(
                model,
                {
                  value: current.companyId,
                  title: current.companyName,
                  options: optionsOf(memberships),
                },
                isBlocked,
                h,
              ),
          }),
          h.p([h.Class("mt-1 text-xs text-muted-foreground")], [membershipSummary(current)]),
        ],
        h,
      ),
  }),
);
