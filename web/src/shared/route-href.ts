import { Schema } from "effect";

export const RouteHref = Schema.String.pipe(Schema.brand("RouteHref"));
export type RouteHref = typeof RouteHref.Type;

export const routeHref = <Args extends ReadonlyArray<unknown>>(
  route: Readonly<{ href: (...args: Args) => string }>,
  ...args: Args
): RouteHref => RouteHref.make(route.href(...args));
