import { Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import type { FlagRegistry } from "../feature-flag-contract";
import { FEATURE_FLAG_REGISTRY } from "../feature-flag-registry";
import { featureGateLayer, releasedFeatures } from "../feature-flags";
import { requireActor } from "../membership/guard";
import { SpaApi } from "../spa-contract";
import { dieOnBoundary, headersOf } from "./request-http-api";

export const FeatureGateLive = featureGateLayer;

export const releasedFeaturesFor = <R extends FlagRegistry>(registry: R) => {
  const evaluatesForCompanies = Object.values(registry).includes("companies");
  return Effect.fnUntraced(function* (headers: Headers) {
    const signedIn = evaluatesForCompanies
      ? yield* Effect.option(requireActor(headers))
      : Option.none();
    return yield* releasedFeatures(
      registry,
      Option.getOrUndefined(Option.map(signedIn, ({ actor }) => actor)),
    );
  });
};

const releasedFeaturesOfRequest = releasedFeaturesFor(FEATURE_FLAG_REGISTRY);

export const ReleasedFeaturesHandlers = HttpApiBuilder.group(
  SpaApi,
  "releasedFeatures",
  (handlers) =>
    handlers.handle(
      "get",
      Effect.fnUntraced(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        return yield* releasedFeaturesOfRequest(headersOf(request));
      }, dieOnBoundary),
    ),
);
