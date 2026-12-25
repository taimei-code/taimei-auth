import { createWorker, type WorkerExports, type WorkerHandler } from "../src/worker";
import { mountNonProductionRoutes, type NonProductionRouteOptions } from "./non-production-routes";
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
  beforeFirstRequest,
  ...routes
}: Omit<NonProductionRouteOptions, "recordsEmailTo"> & {
  email: NonProductionEmail;
  beforeFirstRequest: () => Promise<void>;
}): WorkerExports =>
  createWorker({
    emailSender: email.sender,
    featureFlags: routes.featureFlags?.layer,
    beforeFirstRequest,
    extendBeforeStatic: mountNonProductionRoutes({
      ...routes,
      recordsEmailTo: email.recordsEmailTo,
    }),
    wrapHandler: servedOnlyInNonProduction,
  });
