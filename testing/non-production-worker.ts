import type { Hono } from "hono";
import { createWorker, type WorkerExports, type WorkerHandler } from "../src/worker";
import type { LocalFlagStoreApp } from "./dev-home";
import type { FakeFlagship } from "./feature-flags";
import { mountNonProductionRoutes } from "./non-production-routes";
import {
  usesNonProductionRedirectHosts,
  serveOnlyWithNonProductionRedirectHosts,
} from "./non-production-redirect-hosts-check";
import { serveOnlyOutsideProduction } from "./serve-only-outside-production";
import type { NonProductionEmail } from "./sent-links";

const servedOnlyInNonProduction = (handler: WorkerHandler) =>
  serveOnlyOutsideProduction(
    serveOnlyWithNonProductionRedirectHosts(usesNonProductionRedirectHosts, handler),
  );

export const nonProductionWorker = ({
  email,
  featureFlags,
  localFlagStoreApp,
  consumerApiOverHttp,
  beforeFirstRequest,
}: {
  email: NonProductionEmail;
  consumerApiOverHttp: Hono | null;
  featureFlags?: FakeFlagship;
  localFlagStoreApp?: LocalFlagStoreApp;
  beforeFirstRequest: () => Promise<void>;
}): WorkerExports =>
  createWorker({
    emailSender: email.sender,
    featureFlags: featureFlags?.layer,
    beforeFirstRequest,
    extendBeforeStatic: mountNonProductionRoutes({
      recordsEmailTo: email.recordsEmailTo,
      featureFlags,
      localFlagStoreApp,
      consumerApiOverHttp,
    }),
    wrapHandler: servedOnlyInNonProduction,
  });
