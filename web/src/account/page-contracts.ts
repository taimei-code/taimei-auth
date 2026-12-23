import { Array, Predicate, Schema, SchemaTransformation } from "effect";
import { Feature, UiSchema } from "effect/ui";

import { NoticeTone } from "../shared/ui/toast-view";
import { CompanyMemberships, RefreshTexts, Switching } from "./current-company";

const LastOfRepeatedValues = Schema.optional(
  Schema.Union([Schema.String, Schema.NonEmptyArray(Schema.String)]).pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transform({
        decode: (value: string | Array.NonEmptyReadonlyArray<string>) =>
          Predicate.isString(value) ? value : Array.lastNonEmpty(value),
        encode: (value: string): string | Array.NonEmptyReadonlyArray<string> => value,
      }),
    ),
  ),
);

export const MembersSearch = Schema.Struct({
  service_name: LastOfRepeatedValues,
  redirect_url: LastOfRepeatedValues,
});

const CompanyPageProps = Schema.Struct({ companyMemberships: CompanyMemberships });

const NoPageProps = Schema.Struct({});

const PAGE_EVENT_FIELDS = {
  Notified: { tone: NoticeTone, text: Schema.String },
  RequiredSignIn: {},
  RequiredReauthentication: {},
};

export const PageEvents = UiSchema.TaggedEnum(PAGE_EVENT_FIELDS);
export type PageEvents = typeof PageEvents.Type;

export const CompaniesPageEvents = UiSchema.TaggedEnum({
  ...PAGE_EVENT_FIELDS,
  UpdatedCompanyState: { texts: RefreshTexts },
  SelectedCompany: { companyId: Schema.String },
});
export type CompaniesPageEvents = typeof CompaniesPageEvents.Type;

export const CompanySettingsPageEvents = UiSchema.TaggedEnum({
  ...PAGE_EVENT_FIELDS,
  UpdatedCompanyState: { texts: RefreshTexts },
  DeletedCompany: { companyName: Schema.String },
});
export type CompanySettingsPageEvents = typeof CompanySettingsPageEvents.Type;

export class ProfilePage extends Feature.Service<ProfilePage>()("account/ProfilePage", {
  props: CompanyPageProps,
  events: PageEvents,
}) {}

export class CompaniesPage extends Feature.Service<CompaniesPage>()("account/CompaniesPage", {
  props: Schema.Struct({
    companyMemberships: CompanyMemberships,
    switching: Switching,
    focusesTitle: Schema.Boolean,
  }),
  events: CompaniesPageEvents,
}) {}

export class CompanySettingsPage extends Feature.Service<CompanySettingsPage>()(
  "account/CompanySettingsPage",
  { props: CompanyPageProps, events: CompanySettingsPageEvents },
) {}

export class MembersPage extends Feature.Service<MembersPage>()("account/MembersPage", {
  props: Schema.Struct({ companyMemberships: CompanyMemberships, search: MembersSearch }),
  events: PageEvents,
}) {}

export class SecurityPage extends Feature.Service<SecurityPage>()("account/SecurityPage", {
  props: NoPageProps,
  events: PageEvents,
}) {}

export class SessionsPage extends Feature.Service<SessionsPage>()("account/SessionsPage", {
  props: NoPageProps,
  events: PageEvents,
}) {}

export class ConnectionsPage extends Feature.Service<ConnectionsPage>()("account/ConnectionsPage", {
  props: NoPageProps,
  events: PageEvents,
}) {}
