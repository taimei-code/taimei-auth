import { ACCOUNT_HOME_PATH, ACCOUNT_SECURITY_PATH } from "@core/account-paths";
import { Route } from "effect/ui";

import { MembersSearch } from "../../account/page-contracts";
import { routerKeepingTypedUrl } from "../router-keeping-typed-url";

const accountRoutes = {
  Profile: Route.make(ACCOUNT_HOME_PATH),
  Security: Route.make(ACCOUNT_SECURITY_PATH),
  Sessions: Route.make("/account/sessions"),
  Connections: Route.make("/account/connections"),
  Companies: Route.make("/account/companies"),
  Members: Route.make("/account/members", { search: MembersSearch.fields }),
  CompanySettings: Route.make("/account/company-settings"),
  NotFound: Route.make("/account/*"),
};

export const AccountRoute: Route.Union<typeof accountRoutes> = Route.union(accountRoutes);
export type AccountRoute = typeof AccountRoute.Type;

export const ACCOUNT_ROUTER = { ...routerKeepingTypedUrl(AccountRoute), focus: false } as const;
