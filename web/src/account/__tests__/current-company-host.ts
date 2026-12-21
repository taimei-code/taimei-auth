import { Schema } from "effect";
import { Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
  CompanyMemberships,
  CurrentCompany,
  CurrentCompanyMessage,
  CurrentCompanyModel,
  CurrentCompanyOutcome,
  init,
  RefreshCompanyState,
  RefreshTexts,
  refresh,
  stepped,
  SwitchCompany,
  switchTo,
  update as updateCompany,
} from "../current-company";

export const CurrentCompanyHostMessage = UiSchema.TaggedEnum({
  SelectedCompany: { companyId: Schema.String },
  RequestedSwitch: { companyId: Schema.String },
  RequestedRefresh: { texts: RefreshTexts },
  ReceivedCurrentCompanyMessage: { message: CurrentCompanyMessage },
});

const CurrentCompanyHostModel = Schema.Struct({
  company: CurrentCompanyModel,
  outcomes: Schema.Array(CurrentCompanyOutcome),
});

type HostStep = Component.Step<
  typeof CurrentCompanyHostModel.Type,
  typeof CurrentCompanyHostMessage.Type,
  never,
  never,
  {}
>;

type HostedStep = Component.Step<
  typeof CurrentCompanyHostModel.Type,
  typeof CurrentCompanyHostMessage.Type,
  never,
  SwitchCompany | RefreshCompanyState,
  {}
>;

const recorded = (outcome: CurrentCompanyOutcome) => (step: HostedStep) =>
  step.evolve({ outcomes: (outcomes) => [...outcomes, outcome] });

const hostConfig = ($: HostStep) => ({
  set: (company: CurrentCompanyModel) => $.evolve({ company }),
  toMessage: (message: CurrentCompanyMessage) =>
    CurrentCompanyHostMessage.ReceivedCurrentCompanyMessage({ message }),
  outcomes: {
    Notified: recorded,
    RequiredSignIn: recorded,
    RefreshedCompanyState: recorded,
    ChangedCurrentMembership: recorded,
  },
});

export const CurrentCompanyHost = Html.component({
  name: "CurrentCompanyHost",
  props: Schema.Struct({ state: CompanyMemberships, isBlocked: Schema.Boolean }),
  model: CurrentCompanyHostModel,
  message: CurrentCompanyHostMessage,
}).make({
  init: ($) => ({ company: init($.props.state), outcomes: [] }),
  update: {
    SelectedCompany: ($, { companyId }) =>
      stepped(switchTo($.model.company, companyId), hostConfig($)),
    RequestedSwitch: ($, { companyId }) =>
      stepped(switchTo($.model.company, companyId), hostConfig($)),
    RequestedRefresh: ($, { texts }) => stepped(refresh($.model.company, texts), hostConfig($)),
    ReceivedCurrentCompanyMessage: ($, { message }) =>
      stepped(updateCompany($.model.company, message), hostConfig($)),
  },
  view: (h, model) =>
    CurrentCompany(h, {
      props: { company: model.company, isBlocked: h.props.isBlocked },
      onEmit: {
        SelectedCompany: ({ companyId }) =>
          CurrentCompanyHostMessage.SelectedCompany({ companyId }),
      },
    }),
});
