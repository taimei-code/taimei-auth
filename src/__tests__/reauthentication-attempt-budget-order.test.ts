import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Reauthenticated } from "../account/reauthentication-contract";
import { MfaChangeBudget, MfaGroup } from "../mfa/mfa-contract";
import { PasskeyChangeBudget } from "../passkey/passkey-contract";
import { spaEndpointTable } from "../spa-contract-table";
import { REPO_ROOT, TYPECHECK_TIMEOUT_MS, typecheckSources } from "./config-invariant-helpers";

const contract = (path: string) => join(REPO_ROOT, path);

const IMPORTS = `
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Authenticated } from "${contract("src/account/actor-contract")}";
import { Reauthenticated } from "${contract("src/account/reauthentication-contract")}";
import { MfaChangeBudget, MfaGroup } from "${contract("src/mfa/mfa-contract")}";
import { PasskeyGroup, PasskeyChangeBudget } from "${contract("src/passkey/passkey-contract")}";
import type { EndpointsBreakingSessionMiddleware } from "${contract("src/account/reauthentication-contract")}";
`;

const requiresNothingOutside = (group: string) =>
  `export const ${group}RequiresNothingOutside: [HttpApiGroup.MiddlewareServices<typeof ${group}>] extends [never] ? true : false = true;\n`;

const probedGroup = (endpointMiddleware: readonly string[], groupMiddleware: readonly string[]) => `
class Probed extends HttpApiGroup.make("probed")
  .add(HttpApiEndpoint.post("act", "/act")${endpointMiddleware.map((name) => `.middleware(${name})`).join("")})
${groupMiddleware.map((name) => `  .middleware(${name})`).join("\n")} {}
${requiresNothingOutside("Probed")}`;

const BUDGETS = [
  { budgetName: "MFA の変更の試行枠", budget: "MfaChangeBudget" },
  { budgetName: "パスキーの変更の試行枠", budget: "PasskeyChangeBudget" },
];

const DECLARATIONS: ReadonlyArray<{
  readonly name: string;
  readonly declaration: string;
  readonly passes: boolean;
}> = [
  {
    name: "再認証を求める endpoint から試行枠を外すと、型検査が落ちる",
    declaration: probedGroup(["Reauthenticated"], ["Authenticated"]),
    passes: false,
  },
  ...BUDGETS.flatMap(({ budgetName, budget }) => [
    {
      name: `再認証より内側に${budgetName}を並べた endpoint は、型検査が落ちる`,
      declaration: probedGroup([budget, "Reauthenticated"], ["Authenticated"]),
      passes: false,
    },
    {
      name: `再認証より外側に${budgetName}を並べた endpoint は、型検査を通る`,
      declaration: probedGroup(["Reauthenticated", budget], ["Authenticated"]),
      passes: true,
    },
  ]),
  {
    name: "同じ試行枠を再認証の前後の両方に足した宣言は、型検査を通る (この並びの誤りは、宣言を回す test が見つける)",
    declaration: probedGroup(
      ["MfaChangeBudget", "Reauthenticated", "MfaChangeBudget"],
      ["Authenticated"],
    ),
    passes: true,
  },
  {
    name: "再認証を endpoint に、試行枠を群に付けた並びは、型検査を通る",
    declaration: probedGroup(["Reauthenticated"], ["PasskeyChangeBudget", "Authenticated"]),
    passes: true,
  },
  {
    name: "今ある MFA の群とパスキーの群は、外から満たす要求が残らず型検査を通る",
    declaration: `${requiresNothingOutside("MfaGroup")}${requiresNothingOutside("PasskeyGroup")}`,
    passes: true,
  },
];

const SESSION_MIDDLEWARE_PROBES = BUDGETS.flatMap(({ budgetName, budget }) => [
  {
    name: `${budgetName}を欠く POST の endpoint を足した群は、型検査が落ちる`,
    budget,
    group: `HttpApiGroup.make("probed").add(HttpApiEndpoint.post("act", "/act")).middleware(Authenticated)`,
  },
  {
    name: `群の middleware で GET の endpoint にも${budgetName}を付けた群は、型検査が落ちる (読むだけの endpoint は試行枠を数えない)`,
    budget,
    group: `HttpApiGroup.make("probed").add(HttpApiEndpoint.get("read", "/read")).add(HttpApiEndpoint.post("act", "/act")).middleware(${budget}).middleware(Authenticated)`,
  },
  {
    name: `${budgetName}を持つ POST の endpoint だけの群がログインを求めないと、型検査が落ちる`,
    budget,
    group: `HttpApiGroup.make("probed").add(HttpApiEndpoint.post("act", "/act").middleware(${budget}))`,
  },
  {
    name: `endpoint の無い群は、${budgetName}で検査すると型検査が落ちる`,
    budget,
    group: `HttpApiGroup.make("probed")`,
  },
]).concat([
  {
    name: "GET の endpoint にほかの群の session ごとの試行枠を付けた群は、型検査が落ちる",
    budget: "PasskeyChangeBudget",
    group: `HttpApiGroup.make("probed").add(HttpApiEndpoint.get("read", "/read").middleware(MfaChangeBudget)).add(HttpApiEndpoint.post("act", "/act").middleware(PasskeyChangeBudget)).middleware(Authenticated)`,
  },
]);

const SESSION_DECLARATIONS = SESSION_MIDDLEWARE_PROBES.map(({ name, budget, group }) => ({
  name,
  declaration: `class Probed extends ${group} {}
export const complete: [EndpointsBreakingSessionMiddleware<typeof Probed, ${budget}>] extends [never] ? true : false = true;
`,
  passes: false,
}));

const fileOf = (index: number) => `declaration-${index}.ts`;

const ALL_DECLARATIONS = [...DECLARATIONS, ...SESSION_DECLARATIONS].map((declaration, index) => ({
  ...declaration,
  file: fileOf(index),
}));

let checked: ReturnType<typeof typecheckSources> | undefined;

const codesOf = (file: string) =>
  (checked ??= typecheckSources(
    "reauthentication-budget-order-",
    Object.fromEntries(
      ALL_DECLARATIONS.map((each) => [each.file, `${IMPORTS}${each.declaration}`]),
    ),
  )).get(file);

const typecheckTests = (declarations: typeof ALL_DECLARATIONS) =>
  test.each(declarations)(
    "$name",
    ({ file, passes }) => {
      expect(codesOf(file)).toEqual(passes ? [] : ["TS2322"]);
    },
    TYPECHECK_TIMEOUT_MS,
  );

describe("再認証を求める endpoint は、session ごとの試行枠を数えた後に評価する並びでなければ型検査で落ちる", () => {
  typecheckTests(ALL_DECLARATIONS.slice(0, DECLARATIONS.length));
});

describe("ログインを求める群は、GET 以外の endpoint だけが session ごとの試行枠を持たなければ型検査で落ちる", () => {
  typecheckTests(ALL_DECLARATIONS.slice(DECLARATIONS.length));
});

const SESSION_BUDGET_KEYS: readonly string[] = [MfaChangeBudget.key, PasskeyChangeBudget.key];

const keysInAddedOrder = (middleware: ReadonlySet<{ key: string }>): string[] =>
  [...middleware].map(({ key }) => key);

const requiresReauthentication = (middleware: ReadonlySet<{ key: string }>): boolean =>
  keysInAddedOrder(middleware).includes(Reauthenticated.key);

const countsSessionBudgetBeforeReauthentication = (
  middleware: ReadonlySet<{ key: string }>,
): boolean => {
  const keys = keysInAddedOrder(middleware);
  return keys
    .slice(keys.indexOf(Reauthenticated.key) + 1)
    .some((key) => SESSION_BUDGET_KEYS.includes(key));
};

describe("SPA の API で再認証を求める endpoint は、再認証より後に session ごとの試行枠を足している (後から足した middleware が先に走る)", () => {
  const reauthenticated = spaEndpointTable().filter(({ middleware }) =>
    requiresReauthentication(middleware),
  );

  test("再認証を求める endpoint を契約から列挙できる", () => {
    expect(reauthenticated.length).toBeGreaterThanOrEqual(4);
  });

  test("どの endpoint も、足した順で再認証より後に session ごとの試行枠がある", () => {
    expect(
      reauthenticated
        .filter(({ middleware }) => !countsSessionBudgetBeforeReauthentication(middleware))
        .map(({ name }) => name),
    ).toEqual([]);
  });

  test("同じ試行枠を再認証の前後の両方に足した宣言は、先に足した位置に残るので並びの誤りとして見つかる (Effect は endpoint の middleware を Set で持つ)", () => {
    const declaredTwice = MfaGroup.endpoints.status
      .middleware(MfaChangeBudget)
      .middleware(Reauthenticated)
      .middleware(MfaChangeBudget);

    expect(countsSessionBudgetBeforeReauthentication(declaredTwice.middlewares)).toBe(false);
  });
});
