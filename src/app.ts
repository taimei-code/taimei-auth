import { AUTH_RPC_PATH } from "@taimei-code/auth-client";
import { Effect } from "effect";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { auth } from "./auth";
import { handleRpc } from "./rpc/fetch-handler";
import { loginShortcut } from "./handlers/login-shortcut";
import { canaryToken } from "./handlers/canary-token";
import { health } from "./handlers/health";
import { mountSpaApi } from "./handlers/spa-http-api";
import { authEntryRedirect } from "./handlers/auth-entry-redirect";
import { CONTINUE, runMiddleware, runRoute } from "./handlers/run-route";
import { captureThrown, internalErrorResponse } from "./handlers/client-facing-error";
import { NotFound } from "./failures";
import { ATTEMPT_BUDGETS } from "./attempt-budget";
import { attemptBudgetMiddleware } from "./handlers/attempt-budget-hono";
import { getClientContext } from "./request-context";
import { withClientIp } from "./client-ip";
import { verifyServiceKey } from "./service-key";
import { getTrustedOrigins } from "./env";
import {
  clearSiteDataOnSignOut,
  noStoreUnlessCacheControlSet,
  securityHeaders,
} from "./security-headers";

async function readEmailWithoutCloningBody(c: Context): Promise<string> {
  const body = await c.req
    .json<Record<string, unknown>>()
    .catch(() => ({}) as Record<string, unknown>);
  return typeof body?.email === "string" ? body.email : "unknown";
}

export const BETTER_AUTH_METHODS = ["GET", "POST"] as const;

const LINK_SOCIAL_CLOSED_BEFORE_BETTER_AUTH = `/api/auth${"/link-social" satisfies typeof auth.api.linkSocialAccount.path}`;

export type AppOptions = {
  mountStatic: (app: Hono) => void;
  resolveClientIp: (headers: Headers, env: unknown) => string | null;
};

export function buildApp(options: AppOptions): Hono {
  const app = new Hono();

  app.use("*", securityHeaders);
  app.use("/api/*", noStoreUnlessCacheControlSet);

  const allowedOrigins = getTrustedOrigins();
  app.use(
    "*",
    cors({
      origin: allowedOrigins,
      credentials: true,
      allowHeaders: ["Content-Type", "Authorization", "X-Service-Key", "Connect-Protocol-Version"],
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    }),
  );

  app.use(`${AUTH_RPC_PATH}/*`, (c, next) =>
    runMiddleware(
      c,
      next,
      verifyServiceKey(c.req.header("X-Service-Key")).pipe(Effect.as(CONTINUE)),
    ),
  );

  app.all(
    `${AUTH_RPC_PATH}/*`,
    async (c) => (await handleRpc(c.req.raw)) ?? runRoute(c, new NotFound()),
  );

  app.route("/", loginShortcut);

  app.use(
    "/auth/canary-token/*",
    attemptBudgetMiddleware(
      ATTEMPT_BUDGETS.canaryTokenPerIp,
      (c) => getClientContext(c.req.raw.headers).ip,
    ),
  );
  app.route("/", canaryToken);

  app.use(
    "/api/auth/sign-in/magic-link",
    attemptBudgetMiddleware(
      ATTEMPT_BUDGETS.magicLinkPerIp,
      (c) => getClientContext(c.req.raw.headers).ip,
    ),
    attemptBudgetMiddleware(ATTEMPT_BUDGETS.magicLinkPerEmail, readEmailWithoutCloningBody),
  );

  app.use("/api/auth/sign-out", clearSiteDataOnSignOut);

  app.all(LINK_SOCIAL_CLOSED_BEFORE_BETTER_AUTH, (c) => runRoute(c, new NotFound()));

  app.on([...BETTER_AUTH_METHODS], "/api/auth/*", async (c) => {
    const body = c.req.method === "GET" ? undefined : await c.req.arrayBuffer();
    const request =
      body === undefined
        ? c.req.raw
        : new Request(c.req.raw.url, {
            method: c.req.method,
            headers: c.req.raw.headers,
            body: body.byteLength ? body : undefined,
          });
    return auth.handler(request).catch((error: unknown) => {
      captureThrown(error, "better-auth");
      return internalErrorResponse();
    });
  });

  mountSpaApi(app);

  app.use("/auth/*", authEntryRedirect);

  app.route("/", health);

  options.mountStatic(app);

  const fetchWithoutClientIp = app.fetch;
  app.fetch = (request, env, executionCtx) =>
    fetchWithoutClientIp(
      withClientIp(request, options.resolveClientIp(request.headers, env)),
      env,
      executionCtx,
    );
  return app;
}
