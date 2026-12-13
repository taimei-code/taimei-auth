import { WorkerEntrypoint } from "cloudflare:workers";
import { makeConsumerApiHandler, marked, withFaults } from "./handlers";

const consumerApi = makeConsumerApiHandler();

const respondToConsumer = withFaults((request) => consumerApi.handler(request));

export class ConsumerEntrypoint extends WorkerEntrypoint {
  override async fetch(request: Request): Promise<Response> {
    return marked("named-entrypoint", await respondToConsumer(request));
  }
}

export default {
  fetch: async (): Promise<Response> =>
    marked("default-export", new Response("public default export", { status: 404 })),
};
