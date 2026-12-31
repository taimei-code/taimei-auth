import type { Server } from "bun";
import { type Layer, Option, Schema } from "effect";
import type { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import type { EmailSender } from "../src/email/sender";
import type { FeatureFlags } from "../src/feature-flags";
import { initBunSentry } from "./sentry-bun";
import { buildApp } from "../src/app";
import { boot } from "../src/boot";
import { buildSpaFallbackHandler } from "./spa-fallback";
import { type ProxyTrust, resolveBunClientIp } from "../src/request-context";
import type { TtlStoreBackend } from "../src/ttl-store";

const WEB_DIST = "./web/dist";

const BunPeer = Schema.Struct({ peerAddress: Schema.NullOr(Schema.String) });

const peerAddressOf = (env: unknown): string | null =>
  Option.match(Schema.decodeUnknownOption(BunPeer)(env), {
    onNone: () => null,
    onSome: ({ peerAddress }) => peerAddress,
  });

export const startBunServer = (options: {
  emailSender?: Layer.Layer<EmailSender>;
  ttlStore: TtlStoreBackend;
  featureFlags: Layer.Layer<FeatureFlags>;
  proxyTrust: Exclude<ProxyTrust, { _tag: "Unconfigured" }>;
  extendBeforeStatic?: (app: Hono) => void;
}) => {
  initBunSentry();
  boot(options.ttlStore, options.featureFlags, options.emailSender);

  const spaFallback = buildSpaFallbackHandler(`${WEB_DIST}/index.html`);

  const app = buildApp({
    resolveClientIp: (headers, env) =>
      resolveBunClientIp(headers, peerAddressOf(env), options.proxyTrust),
    mountStatic: (honoApp) => {
      options.extendBeforeStatic?.(honoApp);
      honoApp.use(
        "/auth/*",
        serveStatic({
          root: WEB_DIST,
          rewriteRequestPath: (path) => path.replace(/^\/auth/, ""),
          getContent: async (path) => {
            const file = Bun.file(path);
            return (await file.exists()) ? file : null;
          },
        }),
      );
      honoApp.get("*", spaFallback);
    },
  });

  const port = Number(process.env.PORT) || 3100;
  console.log(`auth-service listening on port ${port}`);

  const fetch = (request: Request, bunServer: Pick<Server<undefined>, "requestIP">) =>
    app.fetch(request, { peerAddress: bunServer.requestIP(request)?.address ?? null });

  return { app, server: { port, fetch } };
};
