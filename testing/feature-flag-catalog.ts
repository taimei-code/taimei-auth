import type { FeatureFlag, FeatureFlagRegistry } from "../src/feature-flags";

type RegisteredFlagCatalog = { readonly [F in FeatureFlag]: FeatureFlagRegistry[F] };

export const FEATURE_FLAG_CATALOG = {} as const satisfies RegisteredFlagCatalog;

export type SwitchableFeatureFlag = keyof typeof FEATURE_FLAG_CATALOG;
