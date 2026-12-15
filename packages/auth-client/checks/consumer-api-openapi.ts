import { join } from "node:path";
import { OpenApi } from "effect/http-api";
import { ConsumerApi } from "../src/consumer-api";

export const CONSUMER_API_OPENAPI_COPY = join(import.meta.dir, "../api/consumer-api.openapi.json");

export const consumerApiOpenApi = () =>
  `${JSON.stringify(OpenApi.fromApi(ConsumerApi), null, 2)}\n`;
