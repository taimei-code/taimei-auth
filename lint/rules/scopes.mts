export const SOURCE_ROOTS = [
  "src",
  "db",
  "web/src",
  "e2e",
  "management",
  "packages",
  "testing",
] as const;

export const PRODUCTION_ROOTS = SOURCE_ROOTS.map((root) => `${root}/**`);

export const REPO = ["**"];
export const SRC = ["src/**"];
export const DB = ["db/**"];
export const WEB = ["web/**"];
export const WEB_SRC = ["web/src/**"];
export const E2E = ["e2e/**"];
export const TESTING = ["testing/**"];
export const SCREENS = ["web/src/**", "web/non-production/**"];

const NON_PRODUCTION_ENTRY_PATH = "web/non-production/main.ts";
const WEB_SRC_ENTRY_PATHS = ["web/src/app/*/entry.ts"];
export const APPLICATION_ENTRY_PATHS = [...WEB_SRC_ENTRY_PATHS, NON_PRODUCTION_ENTRY_PATH];

export const EFFECT_UI_SOURCE = /^effect\/ui(\/|$)/;

export const EFFECT_UI_FILE = "effect/ui を import する file";

export const WEB_EFFECT_SUBPATHS_FOR_SCREENS = [
  "effect/http",
  "effect/crypto",
  "effect/persistence",
  "effect/ui",
  "effect/ui/html",
  "effect/ui/kit",
] as const;

export const WEB_EFFECT_SUBPATHS_FOR_TESTS = [
  "effect/ui/testing",
  "effect/ui/html/testing",
] as const;

export const EFFECT_UI_TEST_RUNNERS = "web/src/shared/__tests__/effect-ui-runners.ts";
