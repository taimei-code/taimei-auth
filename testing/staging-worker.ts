import { requireMarkedDatabase } from "../db/testing/non-production-database";
import { nonProductionWorker } from "./non-production-worker";
import { stagingEmail } from "./staging-email-sender";

export { KvStore } from "../src/worker";

const worker = nonProductionWorker({
  consumerApiOverHttp: null,
  email: stagingEmail,
  beforeFirstRequest: async () => {
    await requireMarkedDatabase();
  },
});

export default worker.publicRoutes;

export const ConsumerEntrypoint = worker.ConsumerEntrypoint;
