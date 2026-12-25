import { type Effect, Exit } from "effect";
import type { Next } from "hono";
import { type AppServices, getRuntime } from "../runtime";
import {
  internalErrorResponse,
  type RouteError,
  settleCause,
  clientFacingErrorResponse,
} from "./client-facing-error";

type RouteContext = {
  readonly req: { readonly method: string; readonly path: string };
  readonly newResponse: (body: Response["body"], init: Response) => Response;
};

export type RouteEffect<A> = Effect.Effect<A, RouteError, AppServices>;

const runAdapted = async <A, Answer>(
  adapter: "runRoute" | "runMiddleware",
  c: RouteContext,
  program: RouteEffect<A>,
  onSuccess: (value: A) => Answer | Promise<Answer>,
): Promise<Answer | Response> => {
  const exit = await getRuntime().runPromiseExit(program);
  if (Exit.isSuccess(exit)) return onSuccess(exit.value);
  const failure = settleCause(exit.cause, {
    label: `[${adapter}] ${c.req.method} ${c.req.path}`,
    tags: { handler: adapter },
    extra: { method: c.req.method, path: c.req.path },
  });
  const res = failure ? clientFacingErrorResponse(failure) : internalErrorResponse();
  return c.newResponse(res.body, res);
};

export const runRoute = (c: RouteContext, program: RouteEffect<Response>) =>
  runAdapted("runRoute", c, program, (response) => response);

export type MiddlewareDecision =
  | { readonly _tag: "Continue" }
  | { readonly _tag: "Respond"; readonly response: Response };

export const CONTINUE: MiddlewareDecision = { _tag: "Continue" };

export const respondWith = (response: Response): MiddlewareDecision => ({
  _tag: "Respond",
  response,
});

export const runMiddleware = (
  c: RouteContext,
  next: Next,
  program: RouteEffect<MiddlewareDecision>,
) =>
  runAdapted<MiddlewareDecision, Response | void>("runMiddleware", c, program, (decision) =>
    decision._tag === "Respond" ? decision.response : next(),
  );
