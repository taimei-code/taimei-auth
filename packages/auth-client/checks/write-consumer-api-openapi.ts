import { CONSUMER_API_OPENAPI_COPY, consumerApiOpenApi } from "./consumer-api-openapi";

await Bun.write(CONSUMER_API_OPENAPI_COPY, consumerApiOpenApi());
