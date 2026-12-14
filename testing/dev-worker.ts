import { requireLocalDatabase } from "../db/testing/local-database";
import { prepareNonProductionTables } from "../db/testing/non-production-tables";
import { FEATURE_FLAGS_BINDING } from "../src/feature-flags";
import { consumerApiOverHttp } from "./consumer-api-over-http";
import { nonProductionWorker } from "./non-production-worker";
import { recordingEmail } from "./sent-links";

export { KvStore } from "../src/worker";

const database = requireLocalDatabase(process.env.NON_PRODUCTION_DATABASE_URL);

const worker = nonProductionWorker({
  consumerApiOverHttp: consumerApiOverHttp(),
  email: recordingEmail,
  localFlagStoreApp: FEATURE_FLAGS_BINDING,
  beforeFirstRequest: () => prepareNonProductionTables(database),
});

export default worker.publicRoutes;

export const ConsumerEntrypoint = worker.ConsumerEntrypoint;
