import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";

import { SpaHttpClient } from "../spa-http-client";

export const fetchStub = (
  impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch => Object.assign(impl, { preconnect: globalThis.fetch.preconnect });

type FetchCall = Readonly<{ url: string; body: string }>;

export const answeringFetchWith = (reply: (call: FetchCall) => Promise<Response>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const original = globalThis.fetch;
      globalThis.fetch = fetchStub(async (input, init) =>
        reply({
          url: input instanceof Request ? input.url : String(input),
          body: typeof init?.body === "string" ? init.body : "",
        }),
      );
      return original;
    }),
    (original) =>
      Effect.sync(() => {
        globalThis.fetch = original;
      }),
  );

export const spaHttpClientOver = (fetch: typeof globalThis.fetch) =>
  SpaHttpClient.layer("http://localhost").pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
  );

export const answeringSpaHttpClient = (answer: (url: URL, headers: Headers) => Response) =>
  spaHttpClientOver(
    fetchStub(async (input, init) =>
      answer(new URL(input instanceof Request ? input.url : input), new Headers(init?.headers)),
    ),
  );

export const recordingSpaHttpClient = (answer: (path: string) => unknown) => {
  const sent: Array<Readonly<{ path: string; body: unknown }>> = [];
  const layer = spaHttpClientOver(
    fetchStub(async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      const text = await new Response(init?.body).text();
      const body: unknown = text === "" ? null : JSON.parse(text);
      sent.push({ path: pathname, body });
      return Response.json(answer(pathname));
    }),
  );
  return { sent, layer };
};

export const replyingSpaHttpClient = () => {
  let reply: () => Promise<Response> = () => Promise.resolve(new Response(null, { status: 500 }));
  return {
    layer: spaHttpClientOver(fetchStub(() => reply())),
    answerWith: (status: number, body?: unknown) => {
      reply = () =>
        Promise.resolve(
          new Response(body === undefined ? null : JSON.stringify(body), {
            status,
            headers: body === undefined ? {} : { "content-type": "application/json" },
          }),
        );
    },
    failToConnect: () => {
      reply = () => Promise.reject(new TypeError("network down"));
    },
    neverAnswer: () => {
      reply = () => new Promise<Response>(() => {});
    },
    stallBodyAfterHeaders: () => {
      reply = () =>
        Promise.resolve(
          new Response(new ReadableStream({ start: () => {} }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
    },
  };
};
