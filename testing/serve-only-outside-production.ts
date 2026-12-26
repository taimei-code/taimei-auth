import type { FetchHandler } from "../src/secret-bindings";

const APP_ENVS_OUTSIDE_PRODUCTION: ReadonlySet<string | undefined> = new Set([
  "development",
  "test",
  "staging",
]);

export const OUTSIDE_PRODUCTION_ONLY_MESSAGE =
  "FATAL: the non-production entries serve requests only with APP_ENV=development, APP_ENV=test, or APP_ENV=staging.";

export const isOutsideProduction = (appEnv: string | undefined): boolean =>
  APP_ENVS_OUTSIDE_PRODUCTION.has(appEnv);

export const testAppEnvUnlessGivenProduction = (given: {
  readonly APP_ENV?: string | undefined;
}): { readonly APP_ENV: "test" } => {
  if (given.APP_ENV !== undefined && !isOutsideProduction(given.APP_ENV)) {
    throw new Error(OUTSIDE_PRODUCTION_ONLY_MESSAGE);
  }
  return { APP_ENV: "test" };
};

export const serveOnlyOutsideProduction = <Env extends { APP_ENV?: string }, Ctx>(
  handler: FetchHandler<Env, Ctx>,
): FetchHandler<Env, Ctx> => ({
  fetch: async (req, env, ctx) =>
    isOutsideProduction(env.APP_ENV)
      ? handler.fetch(req, env, ctx)
      : new Response(OUTSIDE_PRODUCTION_ONLY_MESSAGE, { status: 500 }),
});
