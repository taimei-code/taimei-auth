import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeJson, decodeJsonc, REPO_ROOT } from "./config-invariant-helpers";

const Ranges = Schema.Record(Schema.String, Schema.String);

const DependencyRanges = Schema.Struct({
  dependencies: Schema.optionalKey(Ranges),
  optionalDependencies: Schema.optionalKey(Ranges),
  peerDependencies: Schema.optionalKey(Ranges),
});
const isDependencyRanges = Schema.is(DependencyRanges);

const Lockfile = Schema.Struct({
  packages: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
});

const Manifest = Schema.Struct({ overrides: Ranges });

const ADVISORY_FLOOR_OUTSIDE_RANGE =
  "advisory の修正版を下限に置いた override で、依存元の範囲に修正版が無い (ADR-0009)";
const ONE_VERSION_FOR_INCOMPATIBLE_RANGES =
  "undici の override は @vercel/blob に GHSA-vxpw-j846-p89q の修正版 (6.x) を入れるためにあり、override は 1 つの版しか置けないので、6 系でない範囲の依存元を満たせない (ADR-0009)";

const OVERRIDE_RANGE_EXCEPTIONS: Readonly<Record<string, string>> = {
  "esbuild <- @esbuild-kit/core-utils": ADVISORY_FLOOR_OUTSIDE_RANGE,
  "esbuild <- drizzle-kit": ADVISORY_FLOOR_OUTSIDE_RANGE,
  "esbuild <- tsx": ADVISORY_FLOOR_OUTSIDE_RANGE,
  "undici <- @effect/platform-node": ONE_VERSION_FOR_INCOMPATIBLE_RANGES,
  "undici <- miniflare": ONE_VERSION_FOR_INCOMPATIBLE_RANGES,
  "ws <- miniflare":
    "miniflare が exact で置く ws は GHSA-37g9-w4hg-h9qr (ws <8.23.0) の影響版なので、override で修正版に上げる",
};

const nameOf = (id: string) => id.slice(0, id.indexOf("@", 1));

const overridesOutsideDependentRanges = () => {
  const { overrides } = decodeJson(Manifest, readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
  const { packages } = decodeJsonc(Lockfile, readFileSync(join(REPO_ROOT, "bun.lock"), "utf8"));
  const pairs = new Set<string>();
  for (const name of Object.keys(overrides)) {
    const version = String(packages[name]?.[0]).slice(name.length + 1);
    for (const entry of Object.values(packages)) {
      const declared = entry.find(isDependencyRanges);
      const ranges = [
        declared?.dependencies?.[name],
        declared?.optionalDependencies?.[name],
        declared?.peerDependencies?.[name],
      ].filter((range) => range !== undefined);
      if (ranges.some((range) => !Bun.semver.satisfies(version, range))) {
        pairs.add(`${name} <- ${nameOf(String(entry[0]))}`);
      }
    }
  }
  return [...pairs].sort();
};

describe("package.json の overrides は、依存元が宣言した版の範囲を勝手に外さない", () => {
  test("overrides で固定した版が依存元の範囲の外にある組は、理由を書いた例外の組だけである", () => {
    expect(overridesOutsideDependentRanges()).toEqual(
      Object.keys(OVERRIDE_RANGE_EXCEPTIONS).sort(),
    );
  });
});
