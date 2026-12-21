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
import { authErrorAlertView } from "../../auth/pages/AuthError";

const pageNotYetMigrated = <Self, Props>(page: Feature.Service<Self, Props, never>) =>
  page.toLayer(
    Html.component({
      name: "PageNotYetMigrated",
      props: page.props,
      model: Schema.Null,
      message: UiSchema.TaggedEnum({}),
    }).make({
      init: () => null,
      update: {},
      view: (h) => authErrorAlertView(h, Option.none()),
    }),
  );

export const PAGES_NOT_YET_MIGRATED = Layer.mergeAll(
  pageNotYetMigrated(ProfilePage),
  pageNotYetMigrated(CompaniesPage),
  pageNotYetMigrated(CompanySettingsPage),
  pageNotYetMigrated(MembersPage),
  pageNotYetMigrated(SecurityPage),
  pageNotYetMigrated(SessionsPage),
  pageNotYetMigrated(ConnectionsPage),
);
