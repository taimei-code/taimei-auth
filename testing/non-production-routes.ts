import type { Hono } from "hono";
import { devHomeRoutes, type LocalFlagStoreApp } from "./dev-home";
import { e2eLoginLinkRoutes, e2eLoginLinksEnabled } from "./e2e-login-links";
import type { FakeFlagship } from "./feature-flags";
import { featureFlagEvaluationRoutes, featureFlagRoutes, testingApiRoutes } from "./routes";
import type { NonProductionEmail } from "./sent-links";

export type NonProductionRouteOptions = Pick<NonProductionEmail, "recordsEmailTo"> & {
  consumerApiOverHttp?: Hono;
  featureFlags?: FakeFlagship;
  localFlagStoreApp?: LocalFlagStoreApp;
};

export const nonProductionRoutes = ({
  e2eLoginLinks,
  featureFlags,
  consumerApiOverHttp,
  ...devHome
}: NonProductionRouteOptions & { e2eLoginLinks: boolean }): Hono[] => [
  testingApiRoutes(),
  devHomeRoutes(devHome),
  ...(e2eLoginLinks ? [e2eLoginLinkRoutes()] : []),
  ...(featureFlags ? [featureFlagRoutes(featureFlags)] : []),
  ...(devHome.localFlagStoreApp ? [featureFlagEvaluationRoutes()] : []),
  ...(consumerApiOverHttp ? [consumerApiOverHttp] : []),
];

export const mountNonProductionRoutes =
  (options: NonProductionRouteOptions) =>
  (app: Hono): void => {
    const e2eLoginLinks = e2eLoginLinksEnabled();
    for (const routes of nonProductionRoutes({ ...options, e2eLoginLinks })) app.route("/", routes);
  };
