import { Context, Effect, Layer, Record } from "effect";
import { type Actor, CurrentActor } from "./account/actor-contract";
import {
  CompanyFeatureGate,
  FeatureGate,
  type FlagOf,
  type FlagRegistry,
  GatedBy,
} from "./feature-flag-contract";
import { FeatureUnavailable } from "./failures";

export const FEATURE_FLAGS_BINDING = "FLAGS";

export type FlagActor = Pick<Actor, "lastUsedCompanyId">;

export type FlagContext = { readonly companyId?: string };

export const flagContextOf = (actor: FlagActor | undefined): FlagContext => {
  const companyId = actor?.lastUsedCompanyId;
  return typeof companyId === "string" ? { companyId } : {};
};

export class FeatureFlags extends Context.Service<
  FeatureFlags,
  { readonly isOn: (flag: string, context: FlagContext) => Effect.Effect<boolean> }
>()("taimei/FeatureFlags") {}

export type FeatureFlagsEnv = { readonly [FEATURE_FLAGS_BINDING]: Flagship };

const OFF_WHEN_UNEVALUATED = false;

const EVALUATION_TIMEOUT = "2 seconds";

const MISSING_FLAG_ERROR_CODE = "FLAG_NOT_FOUND";

const offAfterFailure = (flag: string, reason: string) =>
  Effect.logWarning("feature-flags: evaluation failed", flag, reason).pipe(
    Effect.as(OFF_WHEN_UNEVALUATED),
  );

export const flagshipFeatureFlags = (env: {
  readonly [FEATURE_FLAGS_BINDING]: Pick<Flagship, "getBooleanDetails">;
}): Layer.Layer<FeatureFlags> => {
  const binding = env[FEATURE_FLAGS_BINDING];
  return Layer.succeed(FeatureFlags, {
    isOn: (flag, context) =>
      Effect.tryPromise({
        try: () => binding.getBooleanDetails(flag, OFF_WHEN_UNEVALUATED, context),
        catch: (thrown) => (thrown instanceof Error ? thrown.message : String(thrown)),
      }).pipe(
        Effect.timeout(EVALUATION_TIMEOUT),
        Effect.matchEffect({
          onFailure: (failure) => offAfterFailure(flag, String(failure)),
          onSuccess: (details) =>
            details.errorCode === undefined
              ? Effect.succeed(details.value)
              : details.errorCode === MISSING_FLAG_ERROR_CODE
                ? Effect.succeed(OFF_WHEN_UNEVALUATED)
                : offAfterFailure(flag, details.errorCode),
        }),
      ),
  });
};

export const featureFlagsAllOff = (): Layer.Layer<FeatureFlags> =>
  Layer.succeed(FeatureFlags, { isOn: () => Effect.succeed(false) });

const contextFor = (
  registry: FlagRegistry,
  flag: string,
  actor: FlagActor | undefined,
): FlagContext => (registry[flag] === "companies" ? flagContextOf(actor) : {});

export const releasedFeatures = <R extends FlagRegistry>(
  registry: R,
  actor: FlagActor | undefined,
) =>
  FeatureFlags.use((flags) =>
    Effect.all(
      Record.map(registry, (_, flag) => flags.isOn(flag, contextFor(registry, flag, actor))),
      { concurrency: "unbounded" },
    ),
  ) as Effect.Effect<Record<FlagOf<R>, boolean>, never, FeatureFlags>;

type GatedEndpoint = {
  readonly endpoint: {
    readonly identifier: string;
    readonly annotations: Context.Context<never>;
  };
  readonly group: { readonly identifier: string };
};

const gatedBy = (isOn: (flag: string) => Effect.Effect<boolean>) =>
  Effect.fnUntraced(function* <A, E, R>(
    httpEffect: Effect.Effect<A, E, R>,
    { endpoint, group }: GatedEndpoint,
  ) {
    const flag = Context.getOrUndefined(endpoint.annotations, GatedBy);
    if (flag === undefined) {
      return yield* Effect.die(
        new Error(`flag の無い gate: ${group.identifier}.${endpoint.identifier}`),
      );
    }
    if (!(yield* isOn(flag))) return yield* new FeatureUnavailable();
    return yield* httpEffect;
  });

export const featureGateLayer: Layer.Layer<FeatureGate | CompanyFeatureGate, never, FeatureFlags> =
  Layer.mergeAll(
    Layer.effect(
      FeatureGate,
      FeatureFlags.use((flags) =>
        Effect.succeed(FeatureGate.of(gatedBy((flag) => flags.isOn(flag, {})))),
      ),
    ),
    Layer.effect(
      CompanyFeatureGate,
      FeatureFlags.use((flags) =>
        Effect.succeed(
          CompanyFeatureGate.of((httpEffect, options) =>
            Effect.gen(function* () {
              const context = flagContextOf(yield* CurrentActor);
              return yield* gatedBy((flag) => flags.isOn(flag, context))(httpEffect, options);
            }),
          ),
        ),
      ),
    ),
  );
