import { Option } from "effect";
import type { Route } from "effect/ui";

export const routerKeepingTypedUrl = (routes: Route.AnyUnion) => {
  const routesKeepingTypedUrl: Route.AnyUnion = {
    ...routes,
    resolve: (url) =>
      Option.map(routes.resolve(url), (resolved) => ({
        ...resolved,
        redirected: false,
      })),
  };
  return { routes: routesKeepingTypedUrl, restore: false, announce: false } as const;
};
