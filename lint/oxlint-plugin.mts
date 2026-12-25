import { globPattern } from "./engine/paths.mts";
import { type Rule, ruleOf, type Rules } from "./engine/rule.mts";
import { adrRules } from "./rules/adr.mts";
import { dbRules } from "./rules/db.mts";
import { repoRules } from "./rules/repo.mts";
import { sdkRules } from "./rules/sdk.mts";
import { serverAuthRules } from "./rules/server-auth.mts";
import { serverRules } from "./rules/server.mts";
import { testingRules } from "./rules/testing.mts";
import { webDataRules } from "./rules/web-data.mts";
import { webEffectUiRules } from "./rules/web-effect-ui.mts";
import { webViewRules } from "./rules/web-views.mts";

export { TSCONFIG_PATH_ALIASES } from "./engine/paths.mts";
export { deadAdrsCitedIn } from "./rules/adr.mts";
export {
  isUnsafeRule,
  parseDisableNextLine,
  UNSAFE_TYPE_EXCEPTIONS,
} from "./rules/repo.mts";
export { SHARED_BUTTON_VIEW_MODULE } from "./rules/web-views.mts";

const TABLES: readonly Rules[] = [
  adrRules,
  dbRules,
  repoRules,
  sdkRules,
  serverAuthRules,
  serverRules,
  testingRules,
  webDataRules,
  webEffectUiRules,
  webViewRules,
];

export const RULES: readonly (readonly [string, Rule])[] = TABLES.flatMap((table) =>
  Object.entries(table),
);

export const allowedGlobsMatchingNoFile = (files: readonly string[]) =>
  RULES.flatMap(([name, rule]) =>
    [...(rule.by ?? []), ...Object.keys(rule.allow ?? {})]
      .filter((glob) => !files.some((file) => globPattern(glob).test(file)))
      .map((glob) => `${name}: ${glob}`),
  );

const REPO_FILE_PATH_IN_TEXT =
  /(?<![\w./*@-])(?:[\w.*-]+\/)+[\w.*-]+\.(?:ts|mts|tsx|json|md)(?![\w/])/g;

export const messagePathsMatchingNoFile = (files: readonly string[]) =>
  RULES.flatMap(([name, rule]) =>
    [...rule.message.matchAll(REPO_FILE_PATH_IN_TEXT)]
      .map(([path]) => path)
      .filter((path) => !files.some((file) => globPattern(`**/${path}`).test(file)))
      .map((path) => `${name}: ${path}`),
  );

export default {
  meta: { name: "taimei" },
  rules: Object.fromEntries(RULES.map(([name, rule]) => [name, ruleOf(rule)])),
};
