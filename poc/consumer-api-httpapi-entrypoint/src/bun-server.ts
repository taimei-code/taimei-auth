import { makeConsumerApiHandler, marked, withFaults } from "./handlers";

export const serveConsumerApiOverHttp = (port: number) => {
  const consumerApi = makeConsumerApiHandler();
  const respond = withFaults((request) => consumerApi.handler(request));
  return Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: async (request) => marked("bun-http", await respond(request)),
  });
};
