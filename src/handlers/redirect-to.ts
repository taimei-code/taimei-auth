import type { Context } from "hono";

type RedirectLocation = URL | `/auth/${string}`;

export const redirectTo = (c: Context, location: RedirectLocation) =>
  c.redirect(location instanceof URL ? location.href : location, 302);
