import { Effect } from "effect";

import { fetchStub, spaHttpClientOver } from "./replying-spa-http-client";

type HeldRequest = Readonly<{
  path: string;
  signal: AbortSignal | null | undefined;
  answer: (response: Response) => void;
}>;

export const heldSpaHttpClient = () => {
  const requests: Array<HeldRequest> = [];
  const layer = spaHttpClientOver(
    fetchStub(
      (input, init) =>
        new Promise<Response>((answer) => {
          const { pathname } = new URL(input instanceof Request ? input.url : input);
          requests.push({ path: pathname, signal: init?.signal, answer });
        }),
    ),
  );
  const answer = (index: number, body: unknown, status = 200) =>
    requests[index]?.answer(Response.json(body, { status }));
  const answerPending = Effect.sync(() => {
    for (const request of requests) {
      request.answer(Response.json({ _tag: "RateLimited" }, { status: 429 }));
    }
  });
  return { requests, layer, answer, answerPending };
};

export const arrived = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
