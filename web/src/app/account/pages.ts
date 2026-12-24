import { Layer } from "effect";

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
import { Companies } from "../../company/pages/Companies";
import { CompanySettings } from "../../company/pages/CompanySettings";
import { Members } from "../../membership/pages/Members";

export const ACCOUNT_PAGES = Layer.mergeAll(
  ProfilePage.toLayer(Profile),
  CompaniesPage.toLayer(Companies),
  CompanySettingsPage.toLayer(CompanySettings),
  MembersPage.toLayer(Members),
  SecurityPage.toLayer(Security),
  SessionsPage.toLayer(Sessions),
  ConnectionsPage.toLayer(Connections),
);
