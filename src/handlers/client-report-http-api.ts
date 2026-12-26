import { Array, Effect, Order } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { NotFound } from "../failures";
import { captureMessage } from "../sentry";
import { SpaApi } from "../spa-contract";
import { type SpaEndpoint, spaEndpointTable } from "../spa-contract-table";

const fixedPathsFirst = Order.mapInput(Order.Boolean, ({ path }: SpaEndpoint) =>
  path.includes(":"),
);

const knownEndpoints = Array.sort(spaEndpointTable(), fixedPathsFirst).map(
  ({ name, method, path }) => ({
    name,
    method,
    pattern: new RegExp(`^${path.replace(/:\w+/g, "[^/]+")}$`),
  }),
);

export const ClientReportHandlers = HttpApiBuilder.group(SpaApi, "clientReport", (handlers) =>
  handlers.handle(
    "unreadableResponse",
    Effect.fnUntraced(function* ({ payload }) {
      const endpoint = knownEndpoints.find(
        ({ method, pattern }) => method === payload.method && pattern.test(payload.path),
      );
      if (endpoint === undefined) return yield* new NotFound();
      yield* captureMessage(`SPA が応答を読めなかった: ${endpoint.name}`, {
        level: "warning",
        tags: { component: "spa-unreadable-response", endpoint: endpoint.name },
        extra: { positions: payload.positions },
      });
      return { ok: true as const };
    }),
  ),
);
