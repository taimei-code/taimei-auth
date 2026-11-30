import type { FlagRegistry } from "../feature-flag-contract";

export const TEST_FLAG_REGISTRY = {
  example: "everyone",
  pilot: "companies",
} as const satisfies FlagRegistry;

export const UNREGISTERED_FLAG = "pass-key";
