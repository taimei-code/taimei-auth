import { Layer } from "effect";
import { FindMyWay, HttpRouter, HttpServer } from "effect/http";
import type { AppServices } from "../runtime";
import type { SentryHandlerTag } from "../sentry";
import { httpApiErrorReporterLayer } from "./reporter-http-api";
import { runtimeServices } from "./request-http-api";

type HttpApiRoutes = Layer.Layer<
  never,
  never,
  | HttpRouter.HttpRouter
  | Layer.Success<typeof HttpServer.layerServices>
  | AppServices
  | HttpRouter.Request.From<"Requires", AppServices>
>;

const ONLY_PATHS_HONO_ALREADY_MATCHED = {
  ...FindMyWay.strictConfig,
  maxParamLength: Number.POSITIVE_INFINITY,
};

export const httpApiResponder = (
  routes: HttpApiRoutes,
  handler: SentryHandlerTag,
  services?: Layer.Layer<AppServices>,
): ((request: Request) => Promise<Response>) => {
  let respond: ((request: Request) => Promise<Response>) | undefined;
  return (request) => {
    if (respond === undefined) {
      const provided = services ?? runtimeServices();
      respond = HttpRouter.toWebHandler(
        routes.pipe(
          HttpRouter.provideRequest(provided),
          Layer.provide(provided),
          Layer.provide(httpApiErrorReporterLayer(handler)),
          Layer.provide(HttpServer.layerServices),
        ),
        { disableLogger: true, routerConfig: ONLY_PATHS_HONO_ALREADY_MATCHED },
      ).handler;
    }
    return respond(request);
  };
};
