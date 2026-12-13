import type { Hono } from "hono";
import { devHomeRoutes, type LocalFlagStoreApp } from "./dev-home";
import { e2eLoginLinkRoutes, e2eLoginLinksEnabled } from "./e2e-login-links";
import type { FakeFlagship } from "./feature-flags";
import { featureFlagEvaluationRoutes, featureFlagRoutes, testingApiRoutes } from "./routes";
import type { NonProductionEmail } from "./sent-links";

export const nonProductionRoutes = ({
  e2eLoginLinks,
  recordsEmailTo,
  featureFlags,
  localFlagStoreApp,
  consumerApiOverHttp,
}: {
  e2eLoginLinks: boolean;
  consumerApiOverHttp: Hono | null;
  featureFlags?: FakeFlagship;
  localFlagStoreApp?: LocalFlagStoreApp;
} & Pick<NonProductionEmail, "recordsEmailTo">): Hono[] => [
  testingApiRoutes(),
  devHomeRoutes({ recordsEmailTo, localFlagStoreApp }),
  ...(e2eLoginLinks ? [e2eLoginLinkRoutes()] : []),
  ...(featureFlags ? [featureFlagRoutes(featureFlags)] : []),
  ...(localFlagStoreApp ? [featureFlagEvaluationRoutes()] : []),
  ...(consumerApiOverHttp ? [consumerApiOverHttp] : []),
];

export const mountNonProductionRoutes =
  ({
    recordsEmailTo,
    featureFlags,
    localFlagStoreApp,
    consumerApiOverHttp,
  }: Pick<NonProductionEmail, "recordsEmailTo"> & {
    consumerApiOverHttp: Hono | null;
    featureFlags?: FakeFlagship;
    localFlagStoreApp?: LocalFlagStoreApp;
  }) =>
  (app: Hono): void => {
    for (const routes of nonProductionRoutes({
      e2eLoginLinks: e2eLoginLinksEnabled(),
      recordsEmailTo,
      featureFlags,
      localFlagStoreApp,
      consumerApiOverHttp,
    })) {
      app.route("/", routes);
    }
  };
