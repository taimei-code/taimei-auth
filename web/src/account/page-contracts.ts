import { Array, Predicate, Schema, SchemaTransformation } from "effect";
import { Feature } from "effect/ui";

import { CompanyMemberships } from "./current-company";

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

export class ProfilePage extends Feature.Service<ProfilePage>()("account/ProfilePage", {
  props: CompanyPageProps,
}) {}

export class CompaniesPage extends Feature.Service<CompaniesPage>()("account/CompaniesPage", {
  props: CompanyPageProps,
}) {}

export class CompanySettingsPage extends Feature.Service<CompanySettingsPage>()(
  "account/CompanySettingsPage",
  { props: CompanyPageProps },
) {}

export class MembersPage extends Feature.Service<MembersPage>()("account/MembersPage", {
  props: Schema.Struct({ companyMemberships: CompanyMemberships, search: MembersSearch }),
}) {}

export class SecurityPage extends Feature.Service<SecurityPage>()("account/SecurityPage", {
  props: NoPageProps,
}) {}

export class SessionsPage extends Feature.Service<SessionsPage>()("account/SessionsPage", {
  props: NoPageProps,
}) {}

export class ConnectionsPage extends Feature.Service<ConnectionsPage>()("account/ConnectionsPage", {
  props: NoPageProps,
}) {}
