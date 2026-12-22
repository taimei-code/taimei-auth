import { Effect } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";

export const BETTER_AUTH_FAILURE = {
  status: 500,
  body: { message: "Internal Server Error" },
} as const;

export const whileBetterAuthAnswers = <A>(
  answer: Readonly<{ status: number; body: unknown }>,
  run: () => Promise<A>,
): Promise<A> =>
  runScoped(
    answeringFetchWith(async () => Response.json(answer.body, { status: answer.status })).pipe(
      Effect.andThen(Effect.promise(run)),
    ),
  );
