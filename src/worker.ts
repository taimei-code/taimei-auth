import type { Layer } from "effect";
import type { Hono } from "hono";
import type { EmailSender } from "./email/ports";
import { type FeatureFlags, type FeatureFlagsEnv, flagshipFeatureFlags } from "./feature-flags";
import { runWithRequestPool } from "@/db/client";
import { boot } from "./boot";
import { KvStore as KvStoreBase } from "./kv-store.do";
import { durableObjectBackend, type KvStoreNamespace, type TtlStoreBackend } from "./ttl-store";
import { buildApp } from "./app";
import { withWaitUntil } from "./background";
import * as Sentry from "@sentry/cloudflare";
import { initCloudflareSentry } from "./sentry-cloudflare";
import { WorkerEntrypoint } from "cloudflare:workers";
import { consumerApiResponder } from "./handlers/consumer-http-api";
import { type SentryEnv, sentryOptions } from "./sentry-options";
import { onceUntilSucceeded } from "./once-until-succeeded";
import { withClientIp } from "./client-ip";
import { resolveCloudflareClientIp } from "./request-context";
import { type FetchHandler, resolvingSecretsOnce } from "./secret-bindings";

type Env = SentryEnv &
  FeatureFlagsEnv & {
    HYPERDRIVE: { connectionString: string };
    KV_STORE: KvStoreNamespace;
    CF_VERSION_METADATA: WorkerVersionMetadata;
    ASSETS: { fetch: (req: Request) => Promise<Response> };
  };

const VITE_BASE = "/auth";

type WorkerOptions = {
  emailSender?: Layer.Layer<EmailSender>;
  featureFlags?: Layer.Layer<FeatureFlags>;
  extendBeforeStatic?: (app: Hono) => void;
  beforeFirstRequest?: () => Promise<void>;
};

function copyEnvToProcess(env: Env): void {
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") process.env[k] = v;
  }
  process.env.CF_VERSION_ID = env.CF_VERSION_METADATA.id;
}

const bootOnce = (options: WorkerOptions) => {
  let booted = false;
  let ttlStore: TtlStoreBackend | null = null;
  return (env: Env): void => {
    if (booted) return;
    copyEnvToProcess(env);
    initCloudflareSentry(process.env.SENTRY_DSN);
    ttlStore ??= durableObjectBackend(env.KV_STORE);
    boot(ttlStore, options.featureFlags ?? flagshipFeatureFlags(env), options.emailSender);
    booted = true;
  };
};

const buildPublicApp = (options: WorkerOptions): Hono =>
  buildApp({
    mountStatic: (app) => {
      options.extendBeforeStatic?.(app);
      app.all("*", (c) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- c.env は worker の fetch が app.fetch に渡した Env で、どの runtime でも同じ app を作る Hono の型は Bindings を持たない
        const requestEnv = c.env as Env;
        const url = new URL(c.req.url);
        if (url.pathname.startsWith(`${VITE_BASE}/`)) {
          url.pathname = url.pathname.slice(VITE_BASE.length) || "/";
          return requestEnv.ASSETS.fetch(new Request(url, c.req.raw));
        }
        return requestEnv.ASSETS.fetch(c.req.raw);
      });
    },
  });

export type WorkerHandler = FetchHandler<Env, ExecutionContext>;

export type WorkerHandlers = {
  readonly publicRoutes: WorkerHandler;
  readonly consumerApi: WorkerHandler;
};

export type WorkerExports = {
  readonly publicRoutes: WorkerHandler;
  readonly ConsumerEntrypoint: typeof WorkerEntrypoint<Env>;
};

export const createWorkerHandlers = (options: WorkerOptions = {}): WorkerHandlers => {
  const bootstrap = bootOnce(options);
  const resolvingSecrets = resolvingSecretsOnce();
  const beforeFirstRequest = onceUntilSucceeded(
    options.beforeFirstRequest ?? (() => Promise.resolve()),
  );
  const serving = (respond: WorkerHandler["fetch"]): WorkerHandler => {
    const handler: WorkerHandler = {
      async fetch(req, env, ctx) {
        bootstrap(env);
        const backgroundPromises: Promise<unknown>[] = [];
        return runWithRequestPool(env.HYPERDRIVE.connectionString, async (pool) => {
          try {
            await beforeFirstRequest();
            return await withWaitUntil(
              (promise) => {
                backgroundPromises.push(promise);
              },
              () => respond(req, env, ctx),
            );
          } finally {
            ctx.waitUntil(Promise.allSettled(backgroundPromises).then(() => pool.end()));
          }
        });
      },
    };
    return resolvingSecrets(
      Sentry.withSentry<Env, unknown, unknown, WorkerHandler>(sentryOptions, handler),
    );
  };
  let publicApp: Hono | null = null;
  const respondToConsumerApi = consumerApiResponder();
  return {
    publicRoutes: serving(async (req, env, ctx) => {
      const app = (publicApp ??= buildPublicApp(options));
      return app.fetch(withClientIp(req, resolveCloudflareClientIp(req.headers)), env, ctx);
    }),
    consumerApi: serving((req) => respondToConsumerApi(req)),
  };
};

const consumerEntrypointOf = (handler: WorkerHandler): typeof WorkerEntrypoint<Env> =>
  class extends WorkerEntrypoint<Env> {
    override fetch(request: Request): Promise<Response> {
      return handler.fetch(request, this.env, this.ctx);
    }
  };

export const workerExportsOf = ({ publicRoutes, consumerApi }: WorkerHandlers): WorkerExports => ({
  publicRoutes,
  ConsumerEntrypoint: consumerEntrypointOf(consumerApi),
});

const worker = workerExportsOf(createWorkerHandlers());

export default worker.publicRoutes;

export const ConsumerEntrypoint = worker.ConsumerEntrypoint;

export const KvStore = Sentry.instrumentDurableObjectWithSentry(sentryOptions, KvStoreBase);
