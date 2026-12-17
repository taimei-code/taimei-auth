const SESSION_COOKIE_NAME = "__Secure-better-auth.session_token";

export const sessionCookieOf = (headers: Headers): string | undefined => {
  for (const pair of (headers.get("cookie") ?? "").split(";")) {
    const equalsIndex = pair.indexOf("=");
    if (equalsIndex >= 0 && pair.slice(0, equalsIndex).trim() === SESSION_COOKIE_NAME)
      return pair.slice(equalsIndex + 1).trim() || undefined;
  }
  return undefined;
};
