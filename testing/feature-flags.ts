import type { FlagOf, FlagRegistry } from "../src/feature-flag-contract";
import { FEATURE_FLAG_REGISTRY } from "../src/feature-flag-registry";
import { FEATURE_FLAGS_BINDING, flagshipFeatureFlags } from "../src/feature-flags";
import { featureFlagSwitchRequestOf } from "./testing-contract";

type FlagRules = {
  readonly enabled: boolean;
  readonly everyone: boolean;
  readonly companyIds: readonly string[];
};

const RELEASED: FlagRules = { enabled: true, everyone: true, companyIds: [] };

const ruleMatches = (rules: FlagRules, context: Record<string, unknown>): boolean =>
  (typeof context.companyId === "string" && rules.companyIds.includes(context.companyId)) ||
  rules.everyone;

export const fakeFlagshipWith = <R extends FlagRegistry>(registry: R) => {
  type Flag = FlagOf<R>;
  const switchRequest = featureFlagSwitchRequestOf(registry);
  const rulesByFlag = new Map<string, FlagRules>();
  const removed = new Set<string>();
  let bindingFails = false;
  const switchTo = async (flag: string, rules: FlagRules): Promise<void> => {
    rulesByFlag.set(flag, rules);
    removed.delete(flag);
  };

  const binding = {
    getBooleanDetails: async (
      flagKey: string,
      defaultValue: boolean,
      context: Record<string, unknown> = {},
    ) => {
      if (bindingFails) throw new Error("flagship is unavailable");
      if (removed.has(flagKey)) {
        return { flagKey, value: defaultValue, reason: "ERROR", errorCode: "FLAG_NOT_FOUND" };
      }
      const rules = rulesByFlag.get(flagKey) ?? RELEASED;
      if (!rules.enabled) return { flagKey, value: defaultValue, reason: "DISABLED" };
      return ruleMatches(rules, context)
        ? { flagKey, value: true, reason: "TARGETING_MATCH" }
        : { flagKey, value: defaultValue, reason: "DEFAULT" };
    },
  };

  const on = (flag: Flag): Promise<void> => switchTo(flag, RELEASED);
  const off = (flag: Flag): Promise<void> => switchTo(flag, { ...RELEASED, enabled: false });
  const onlyFor = (flag: Flag, companyIds: readonly string[]): Promise<void> =>
    switchTo(flag, { enabled: true, everyone: false, companyIds });

  return {
    layer: flagshipFeatureFlags({ [FEATURE_FLAGS_BINDING]: binding }),
    on,
    off,
    onlyFor,
    switchRequest,
    switchFlag: (request: typeof switchRequest.Type): Promise<void> =>
      request.state === "onlyFor"
        ? onlyFor(request.flag, request.companyIds)
        : { on, off }[request.state](request.flag),
    remove: (flag: Flag): void => {
      removed.add(flag);
    },
    breakBinding: (): void => {
      bindingFails = true;
    },
    reset: (): void => {
      rulesByFlag.clear();
      removed.clear();
    },
  };
};

export type FakeFlagship<R extends FlagRegistry = typeof FEATURE_FLAG_REGISTRY> = ReturnType<
  typeof fakeFlagshipWith<R>
>;

export const fakeFlagship = (): FakeFlagship => fakeFlagshipWith(FEATURE_FLAG_REGISTRY);
