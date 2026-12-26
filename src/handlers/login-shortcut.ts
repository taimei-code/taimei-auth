import { buildAccountUrl, buildAuthLoginUrl } from "@taimei-code/auth-client";
import { sessionCookieOf } from "../session-cookie";
import { Effect } from "effect";
import { Hono } from "hono";
import type { Context } from "hono";

import { captureCauseAs } from "../sentry";
import { checkSession } from "../session-check";
import { redirectTo } from "./redirect-to";
import { runRoute } from "./run-route";

const PASSTHROUGH_QUERY_KEYS = ["error"] as const;

const buildLoginRedirect = (url: URL): URL => {
  const target = new URL(
    buildAuthLoginUrl({
      authBaseUrl: url.origin,
      service: "accounts",
      returnTo: buildAccountUrl({ authBaseUrl: url.origin }),
    }),
  );

  for (const key of PASSTHROUGH_QUERY_KEYS) {
    const value = url.searchParams.get(key);
    if (value !== null) {
      target.searchParams.set(key, value);
    }
  }

  return target;
};

export const loginShortcutProgram = Effect.fnUntraced(function* (c: Context) {
  const headers = c.req.raw.headers;
  const authenticated = sessionCookieOf(headers)
    ? yield* checkSession(headers).pipe(
        Effect.map((status) => status._tag === "Active"),
        Effect.catchTag(
          ["AuthApiError", "DbError"],
          captureCauseAs(false, { tags: { handler: "loginShortcut" } }),
        ),
      )
    : false;

  c.header("Cache-Control", "private, no-store");
  c.header("Vary", "Cookie");

  const url = new URL(c.req.url);
  return redirectTo(
    c,
    authenticated ? new URL(buildAccountUrl({ authBaseUrl: url.origin })) : buildLoginRedirect(url),
  );
});

const handler = (c: Context) => runRoute(c, loginShortcutProgram(c));

export const loginShortcut = new Hono().get("/", handler).get("/login", handler);
