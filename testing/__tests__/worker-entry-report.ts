import { Schema } from "effect";

export const CONSUMER_ENTRYPOINT_NAME = "ConsumerEntrypoint";

export const STATIC_SERVING_MARKER = "static-asset-served";

const SeenResponse = Schema.Struct({ status: Schema.Finite, body: Schema.String });

export type SeenResponse = typeof SeenResponse.Type;

const SeenContract = Schema.Struct({ session: SeenResponse, checkMemberships: SeenResponse });

export type SeenContract = typeof SeenContract.Type;

export const WorkerEntryReport = Schema.Struct({
  consumerEntrypoint: SeenContract,
  publicRoutes: SeenContract,
});

export const WorkerEntryReportJson = Schema.fromJsonString(WorkerEntryReport);
