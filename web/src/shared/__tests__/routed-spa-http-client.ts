import { Effect } from "effect";

import { fetchStub, spaHttpClientOver } from "./replying-spa-http-client";

type Answer = () => Response | Promise<Response>;

export const refused = (status: number, tag: string) => Response.json({ _tag: tag }, { status });

export const routedSpaHttpClient = (initial: ReadonlyArray<readonly [string, Answer]>) => {
  const sent: Array<Readonly<{ request: string; body: string }>> = [];
  const waiting: Array<(response: Response) => void> = [];
  const answers = new Map<string, Answer>(initial);
  const layer = spaHttpClientOver(
    fetchStub(async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      const request = `${init?.method ?? "GET"} ${pathname}`;
      sent.push({ request, body: await new Response(init?.body).text() });
      return answers.get(request)?.() ?? new Response(null, { status: 404 });
    }),
  );
  return {
    layer,
    countOf: (request: string) => sent.filter((each) => each.request === request).length,
    bodyOf: (request: string): unknown =>
      JSON.parse(sent.findLast((each) => each.request === request)?.body ?? "null"),
    answerWith: (request: string, answer: Answer) => {
      answers.set(request, answer);
    },
    hold: (request: string) => {
      const held: Array<(response: Response) => void> = [];
      answers.set(
        request,
        () =>
          new Promise<Response>((resolve) => {
            held.push(resolve);
            waiting.push(resolve);
          }),
      );
      return held;
    },
    answerWaiting: Effect.sync(() => {
      for (const answer of waiting) {
        answer(new Response(null, { status: 500 }));
      }
    }),
  };
};
