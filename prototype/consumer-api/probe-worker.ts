import { CompanyId, ConsumerApi } from "@taimei-code/auth-client/consumer-api";
import { Effect } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { HttpApiClient } from "effect/http-api";

type Env = { readonly AUTH: { fetch: typeof fetch } };

const BINDING_ORIGIN = "https://taimei-auth";

const describe = <A, E extends { readonly _tag: string }>(
  env: Env,
  ask: (client: HttpApiClient.ForApi<typeof ConsumerApi>) => Effect.Effect<A, E>,
) =>
  HttpApiClient.make(ConsumerApi, {
    baseUrl: BINDING_ORIGIN,
    transformClient: HttpClient.timeout("10 seconds"),
  }).pipe(
    Effect.flatMap(ask),
    Effect.map((value) => ({ outcome: "success", value })),
    Effect.catch((error) => Effect.succeed({ outcome: "failure", tag: error._tag })),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, (input, init) => env.AUTH.fetch(input, init)),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.runPromise,
  );

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/session") {
      const cookie = request.headers.get("x-probe-cookie") ?? undefined;
      return Response.json(
        await describe(env, (client) => client.consumer.session({ headers: { cookie } })),
      );
    }
    if (url.pathname === "/memberships") {
      const companyId = CompanyId.make(url.searchParams.get("companyId") ?? "");
      const userIds = url.searchParams.getAll("userId");
      return Response.json(
        await describe(env, (client) =>
          client.consumer.checkMemberships({ payload: { companyId, userIds } }),
        ),
      );
    }
    return new Response("unknown probe", { status: 404 });
  },
};
