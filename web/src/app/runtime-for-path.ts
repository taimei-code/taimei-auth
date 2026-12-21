export type RuntimeForPath = "Auth" | "FoldkitAccount";

const isAccountPath = (pathname: string) =>
  pathname === "/account" || pathname.startsWith("/account/");

export const runtimeForPath = (pathname: string): RuntimeForPath =>
  isAccountPath(pathname) ? "FoldkitAccount" : "Auth";
