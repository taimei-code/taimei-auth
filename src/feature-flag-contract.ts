import { Context, Record, Schema } from "effect";
import { HttpApiEndpoint, HttpApiGroup, HttpApiMiddleware } from "effect/http-api";
import type { CurrentActor } from "./account/actor-contract";
import { FeatureUnavailable } from "./failures";
import { FEATURE_FLAG_REGISTRY } from "./feature-flag-registry";

export type FlagAudience = "everyone" | "companies";

export type FlagRegistry = { readonly [flag: string]: FlagAudience };

export type FlagOf<R extends FlagRegistry> = Extract<keyof R, string>;

export class GatedBy extends Context.Service<GatedBy, string>()("taimei/GatedBy") {}

type FlagsFor<R extends FlagRegistry, Audience extends FlagAudience> = {
  [F in FlagOf<R>]: R[F] extends Audience ? F : never;
}[FlagOf<R>];

export class FeatureGate extends HttpApiMiddleware.Service<FeatureGate>()("taimei/FeatureGate", {
  error: FeatureUnavailable,
}) {}

export class CompanyFeatureGate extends HttpApiMiddleware.Service<
  CompanyFeatureGate,
  { requires: CurrentActor }
>()("taimei/CompanyFeatureGate", { error: FeatureUnavailable }) {}

type Gated<M extends HttpApiMiddleware.AnyId> = <E extends HttpApiEndpoint.Constraint>(
  endpoint: E,
) => HttpApiEndpoint.AddMiddleware<E, M>;

export const featureGatesOf = <R extends FlagRegistry>(registry: R) => {
  function gate(flag: FlagsFor<R, "everyone">): Gated<FeatureGate>;
  function gate(flag: FlagsFor<R, "companies">): Gated<CompanyFeatureGate>;
  function gate(flag: FlagOf<R>) {
    return (endpoint: HttpApiEndpoint.Constraint) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- gate が受ける endpoint は HttpApiEndpoint.make が作った値で、Constraint の型には annotations・middleware が無い
      const top = endpoint as unknown as HttpApiEndpoint.Top;
      const gatedAlready = Context.getOrUndefined(top.annotations, GatedBy);
      if (gatedAlready !== undefined) {
        throw new Error(
          `${top.identifier} は flag ${gatedAlready} で守っている。1 つの endpoint を守る flag は 1 つ`,
        );
      }
      return (
        registry[flag] === "companies"
          ? top.middleware(CompanyFeatureGate)
          : top.middleware(FeatureGate)
      ).annotate(GatedBy, flag);
    };
  }
  return gate;
};

export const gate = featureGatesOf(FEATURE_FLAG_REGISTRY);

export const ReleasedFeatures = Schema.Struct(
  Record.map(FEATURE_FLAG_REGISTRY, () => Schema.Boolean) as {
    readonly [F in FlagOf<typeof FEATURE_FLAG_REGISTRY>]: Schema.Boolean;
  },
);
type ReleasedFeatures = typeof ReleasedFeatures.Type;

export const NOTHING_RELEASED = Record.map(FEATURE_FLAG_REGISTRY, () => false) as ReleasedFeatures;

export class ReleasedFeaturesGroup extends HttpApiGroup.make("releasedFeatures").add(
  HttpApiEndpoint.get("get", "/api/released-features", { success: ReleasedFeatures }),
) {}
