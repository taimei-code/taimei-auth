import { Hono } from "hono";
import { mountConsumerApi } from "../src/handlers/consumer-http-api";

export const consumerApiOverHttp = (): Hono => {
  const app = new Hono();
  mountConsumerApi(app);
  return app;
};
