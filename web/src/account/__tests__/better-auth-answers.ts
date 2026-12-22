import { Effect } from "effect";

import { runScoped } from "../../shared/__tests__/effect-ui-runners";
import { answeringFetchWith } from "../../shared/__tests__/replying-spa-http-client";

export const BETTER_AUTH_FAILURE = {
  status: 500,
  body: { message: "Internal Server Error" },
} as const;

export const SIGNED_IN_USER = { name: "山田", email: "yamada@example.com" } as const;

type Answer = Readonly<{ status: number; body: unknown }>;

export const signedInWith = (image: string | null): Answer => ({
  status: 200,
  body: {
    session: { id: "session-1", token: "session-token" },
    user: { id: "user-1", ...SIGNED_IN_USER, image },
  },
});

export const SIGNED_IN = signedInWith(null);

const responseOf = ({ status, body }: Answer) => Response.json(body, { status });

export const whileBetterAuthAnswers = <A>(answer: Answer, run: () => Promise<A>): Promise<A> =>
  runScoped(
    answeringFetchWith(async () => responseOf(answer)).pipe(Effect.andThen(Effect.promise(run))),
  );

export const whileProfileUpdateAnswers = <A>(
  answer: Answer,
  run: (sentBodies: ReadonlyArray<string>) => Promise<A>,
): Promise<A> => {
  const sentBodies: Array<string> = [];
  return runScoped(
    answeringFetchWith(async ({ url, body }) => {
      if (!url.endsWith("/update-user")) {
        return responseOf(SIGNED_IN);
      }
      sentBodies.push(body);
      return responseOf(answer);
    }).pipe(Effect.andThen(Effect.promise(() => run(sentBodies)))),
  );
};

export const whileNetworkIsDown = <A>(run: () => Promise<A>): Promise<A> =>
  runScoped(
    answeringFetchWith(() => Promise.reject(new TypeError("network down"))).pipe(
      Effect.andThen(Effect.promise(run)),
    ),
  );
