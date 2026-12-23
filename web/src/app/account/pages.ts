import { Layer, Option, Schema } from "effect";
import { type Feature, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import {
  CompaniesPage,
  CompanySettingsPage,
  ConnectionsPage,
  MembersPage,
  ProfilePage,
  SecurityPage,
  SessionsPage,
} from "../../account/page-contracts";
import { Connections } from "../../account/pages/Connections";
import { Profile } from "../../account/pages/Profile";
import { Security } from "../../account/pages/Security";
import { Sessions } from "../../account/pages/Sessions";
import { authErrorAlertView } from "../../auth/pages/AuthError";
import { Companies } from "../../company/pages/Companies";
import { CompanySettings } from "../../company/pages/CompanySettings";

const pageNotYetMigrated = <Self, Props, Events>(page: Feature.Service<Self, Props, Events>) =>
  page.toLayer(
    Html.component({
      name: "PageNotYetMigrated",
      props: page.props,
      model: Schema.Null,
      message: UiSchema.TaggedEnum({}),
      events: page.events,
    }).make({
      init: () => null,
      update: {},
      view: (h) => authErrorAlertView(h, Option.none()),
    }),
  );

export const ACCOUNT_PAGES = Layer.mergeAll(
  ProfilePage.toLayer(Profile),
  CompaniesPage.toLayer(Companies),
  CompanySettingsPage.toLayer(CompanySettings),
  pageNotYetMigrated(MembersPage),
  SecurityPage.toLayer(Security),
  SessionsPage.toLayer(Sessions),
  ConnectionsPage.toLayer(Connections),
);
