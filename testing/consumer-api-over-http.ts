import { CONSUMER_API_PATH } from "@taimei-code/auth-client/consumer-api";
import { Hono } from "hono";
import { consumerApiResponder } from "../src/handlers/consumer-http-api";

export const consumerApiOverHttp = (): Hono => {
  const respond = consumerApiResponder();
  return new Hono().all(`${CONSUMER_API_PATH}/*`, (c) => respond(c.req.raw));
};
