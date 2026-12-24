export type RuntimeForPath = "Auth" | "Account";

const isAccountPath = (pathname: string) =>
  pathname === "/account" || pathname.startsWith("/account/");

export const runtimeForPath = (pathname: string): RuntimeForPath =>
  isAccountPath(pathname) ? "Account" : "Auth";
