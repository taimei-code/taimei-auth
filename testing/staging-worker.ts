import { requireMarkedDatabase } from "../db/testing/non-production-database";
import { consumerEntrypointOf } from "../src/worker";
import { nonProductionWorker } from "./non-production-worker";
import { stagingEmail } from "./staging-email-sender";

export { KvStore } from "../src/worker";

const worker = nonProductionWorker({
  email: stagingEmail,
  beforeFirstRequest: async () => {
    await requireMarkedDatabase();
  },
});

export default worker.publicRoutes;

export const ConsumerEntrypoint = consumerEntrypointOf(worker.consumerApi);
