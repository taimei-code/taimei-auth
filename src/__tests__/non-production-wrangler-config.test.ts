import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { decodeJsonc, UnknownRecord } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const WranglerConfig = Schema.StructWithRest(
  Schema.Struct({
    name: Schema.String,
    routes: Schema.optionalKey(Schema.Unknown),
    workers_dev: Schema.optionalKey(Schema.Boolean),
    hyperdrive: Schema.Array(
      Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [UnknownRecord]),
    ),
    vars: Schema.Record(Schema.String, Schema.String),
    assets: UnknownRecord,
  }),
  [UnknownRecord],
);

const readConfig = (path: string) => decodeJsonc(WranglerConfig, readRepoFile(path));

const production = readConfig("wrangler.jsonc");
const nonProduction = readConfig("testing/wrangler.jsonc");

const KEYS_ALLOWED_TO_DIFFER = ["name", "main", "routes", "workers_dev", "alias"];

const sharedPartOf = (config: typeof WranglerConfig.Type) => ({
  ...Object.fromEntries(
    Object.entries(config).filter(([key]) => !KEYS_ALLOWED_TO_DIFFER.includes(key)),
  ),
  assets: { ...config.assets, directory: undefined },
  hyperdrive: config.hyperdrive.map((binding) => ({ ...binding, id: undefined })),
  vars: Object.keys(config.vars).sort(),
});

describe("本番以外の worker の config は、誤って deploy しても本番の name・route・DB・vars に載らない", () => {
  test("testing/wrangler.jsonc は本番の値を 1 つも持たない", () => {
    const productionDatabases: readonly string[] = production.hyperdrive.map(({ id }) => id);

    expect(nonProduction.name).not.toBe(production.name);
    expect(nonProduction.routes).toBeUndefined();
    expect(nonProduction.workers_dev).toBe(false);
    expect(nonProduction.hyperdrive.filter(({ id }) => productionDatabases.includes(id))).toEqual(
      [],
    );
    expect(Object.entries(nonProduction.vars).filter(([, value]) => value !== "")).toEqual([]);
  });
});

describe("本番以外の worker の config は、違ってよい key のほかは本番と同じ (互換の日付と DO の migration を写し忘れると、dev と e2e だけが古いまま通る)", () => {
  test("testing/wrangler.jsonc は、name・main・assets の directory・Hyperdrive の id・vars の値・routes・workers_dev・alias のほかは本番と一致する", () => {
    expect(sharedPartOf(nonProduction)).toEqual(sharedPartOf(production));
  });
});
