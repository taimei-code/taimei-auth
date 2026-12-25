import { RouteHref } from "../shared/route-href";

export const routeHref = <Args extends ReadonlyArray<unknown>>(
  route: Readonly<{ href: (...args: Args) => string }>,
  ...args: Args
): RouteHref => RouteHref.make(route.href(...args));
