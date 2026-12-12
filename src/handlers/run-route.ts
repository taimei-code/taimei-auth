import type { Cause, Layer } from "effect";
import { Effect, Exit } from "effect";
import type { Next } from "hono";
import type { AuthApi } from "../auth-service";
import { type AppServices, getRuntime } from "../runtime";
import {
  internalErrorResponse,
  parseClientFacingError,
  type RouteError,
  settleCause,
  clientFacingErrorResponse,
} from "./client-facing-error";

declare module "hono" {
  interface ContextVariableMap {
    authApiLayer?: Layer.Layer<AuthApi>;
  }
}

type RouteContext = {
  readonly req: { readonly method: string; readonly path: string };
  readonly get: (key: "authApiLayer") => Layer.Layer<AuthApi> | undefined;
  readonly newResponse: (body: Response["body"], init: Response) => Response;
};

export type RouteEffect<A> = Effect.Effect<A, RouteError, AppServices>;

const runToExit = <A>(c: RouteContext, program: RouteEffect<A>) => {
  const authApiLayer = c.get("authApiLayer");
  return getRuntime().runPromiseExit(
    authApiLayer ? Effect.provide(program, authApiLayer) : program,
  );
};

export async function runRoute(c: RouteContext, program: RouteEffect<Response>): Promise<Response> {
  const exit = await runToExit(c, program);
  if (Exit.isSuccess(exit)) return exit.value;
  return causeToResponse(c, exit.cause, "runRoute");
}

export type MiddlewareDecision =
  | { readonly _tag: "Continue" }
  | { readonly _tag: "Respond"; readonly response: Response };

export const CONTINUE: MiddlewareDecision = { _tag: "Continue" };

export const respondWith = (response: Response): MiddlewareDecision => ({
  _tag: "Respond",
  response,
});

export async function runMiddleware(
  c: RouteContext,
  next: Next,
  program: RouteEffect<MiddlewareDecision>,
): Promise<Response | void> {
  const exit = await runToExit(c, program);
  if (!Exit.isSuccess(exit)) return causeToResponse(c, exit.cause, "runMiddleware");
  if (exit.value._tag === "Respond") return exit.value.response;
  return next();
}

type Adapter = "runRoute" | "runMiddleware";

function causeToResponse(
  c: RouteContext,
  cause: Cause.Cause<RouteError>,
  adapter: Adapter,
): Response {
  const { failure } = settleCause(cause, parseClientFacingError, {
    label: `[${adapter}] ${c.req.method} ${c.req.path}`,
    tags: { handler: adapter },
    extra: { method: c.req.method, path: c.req.path },
  });
  const res = failure ? clientFacingErrorResponse(failure) : internalErrorResponse();
  return c.newResponse(res.body, res);
}
