import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { STAGES } from "../../infra/stages";
import { decodeJsonc, REPO_ROOT, UnknownRecord } from "./config-invariant-helpers";

const WranglerConfig = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.optionalKey(Schema.String),
    routes: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    workers_dev: Schema.optionalKey(Schema.Boolean),
    hyperdrive: Schema.optionalKey(
      Schema.Array(Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [UnknownRecord])),
    ),
    vars: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    assets: Schema.optionalKey(UnknownRecord),
  }),
  [UnknownRecord],
);

type WranglerConfig = typeof WranglerConfig.Type;

const readWranglerConfig = (path: string): WranglerConfig =>
  decodeJsonc(WranglerConfig, readFileSync(join(REPO_ROOT, path), "utf8"));

const hyperdriveIds = (config: WranglerConfig): string[] =>
  (config.hyperdrive ?? []).map((binding) => binding.id);

const productionValuesIn = (
  nonProduction: WranglerConfig,
  production: WranglerConfig,
): string[] => [
  ...(nonProduction.name === production.name ? ["name"] : []),
  ...(nonProduction.routes !== undefined ? ["routes"] : []),
  ...(nonProduction.workers_dev !== false ? ["workers_dev"] : []),
  ...hyperdriveIds(nonProduction)
    .filter((id) => hyperdriveIds(production).includes(id))
    .map(() => "hyperdrive"),
  ...Object.entries(nonProduction.vars ?? {})
    .filter(([, value]) => value !== "")
    .map(([key]) => `vars.${key}`),
];

const production = readWranglerConfig("wrangler.jsonc");
const nonProduction = readWranglerConfig("testing/wrangler.jsonc");

describe("本番以外の worker の config は、誤って deploy しても本番の name・route・DB・vars に載らない", () => {
  test("testing/wrangler.jsonc は本番の値を 1 つも持たない", () => {
    expect(productionValuesIn(nonProduction, production)).toEqual([]);
  });

  test.each([
    ["name", { name: production.name }],
    ["routes", { routes: [{ pattern: STAGES.production.servedAt.domain, custom_domain: true }] }],
    ["workers_dev", { workers_dev: true }],
    ["hyperdrive", { hyperdrive: production.hyperdrive }],
    ["vars.APP_ENV", { vars: { ...nonProduction.vars, APP_ENV: "production" } }],
  ] as const)("%s を本番の値にすると違反になる", (violation, override) => {
    expect(productionValuesIn({ ...nonProduction, ...override }, production)).toContain(violation);
  });
});

const KEYS_ALLOWED_TO_DIFFER = ["name", "main", "routes", "workers_dev", "alias"] as const;

const sharedPartOf = (config: WranglerConfig): Record<string, unknown> => {
  const shared: Record<string, unknown> = { ...config };
  for (const key of KEYS_ALLOWED_TO_DIFFER) delete shared[key];
  return {
    ...shared,
    assets: config.assets && { ...config.assets, directory: undefined },
    hyperdrive: config.hyperdrive?.map((binding) => ({ ...binding, id: undefined })),
    vars: Object.keys(config.vars ?? {}).sort(),
  };
};

const keysDifferingFromProduction = (nonProductionConfig: WranglerConfig): string[] => {
  const expected = sharedPartOf(production);
  const actual = sharedPartOf(nonProductionConfig);
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])]
    .filter((key) => JSON.stringify(actual[key]) !== JSON.stringify(expected[key]))
    .sort();
};

describe("本番以外の worker の config は、違ってよい key のほかは本番と同じ (互換の日付と DO の migration を写し忘れると、dev と e2e だけが古いまま通る)", () => {
  test("testing/wrangler.jsonc は、name・main・assets の directory・Hyperdrive の id・vars の値・routes・workers_dev・alias のほかは本番と一致する", () => {
    expect(keysDifferingFromProduction(nonProduction)).toEqual([]);
  });

  test.each([
    ["compatibility_date", { compatibility_date: "2099-01-01" }],
    [
      "migrations",
      {
        migrations: [
          { tag: "v1", new_sqlite_classes: ["KvStore"] },
          { tag: "v2", new_sqlite_classes: ["Other"] },
        ],
      },
    ],
  ] as const)("本番以外の %s だけを変えると、食い違いとして報告される", (key, override) => {
    expect(keysDifferingFromProduction({ ...nonProduction, ...override })).toEqual([key]);
  });
});
