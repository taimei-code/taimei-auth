import { Schema } from "effect";
import { CONTRACT_ENDPOINT_IDS } from "../../src/__tests__/consumer-contract-samples";

export const CONSUMER_ENTRYPOINT_NAME = "ConsumerEntrypoint";

export const STATIC_SERVING_MARKER = "static-asset-served";

export const ASSETS_SAW_CLIENT_IP_HEADER = "x-probe-assets-saw-client-ip";

export const FORGED_CLIENT_IP = "198.51.100.66";

export const EDGE_CONNECTING_IP = "203.0.113.77";

const SeenResponse = Schema.Struct({ status: Schema.Finite, body: Schema.String });

export type SeenResponse = typeof SeenResponse.Type;

export const SeenContract = Schema.Record(Schema.Literals(CONTRACT_ENDPOINT_IDS), SeenResponse);

export type SeenContract = typeof SeenContract.Type;

export const WorkerEntryReport = Schema.Struct({
  consumerEntrypoint: SeenContract,
  publicRoutes: SeenContract,
  assetsSawClientIp: Schema.NullOr(Schema.String),
  envKeysRead: Schema.Array(Schema.String),
});

export const WorkerEntryReportJson = Schema.fromJsonString(WorkerEntryReport);
