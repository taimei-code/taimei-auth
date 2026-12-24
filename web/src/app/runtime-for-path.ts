import { ACCOUNT_HOME_PATH } from "@core/account-paths";

export type RuntimeForPath = "Auth" | "Account";

const isAccountPath = (pathname: string) =>
  pathname === ACCOUNT_HOME_PATH || pathname.startsWith(`${ACCOUNT_HOME_PATH}/`);

export const runtimeForPath = (pathname: string): RuntimeForPath =>
  isAccountPath(pathname) ? "Account" : "Auth";
