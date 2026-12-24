import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Schema } from "effect";
import { decodeJson, readOxlintConfig, readPackageJson } from "./config-invariant-helpers";
import { REPO_ROOT } from "./source-scan";

const BiomeConfig = Schema.Struct({
  files: Schema.Struct({ includes: Schema.Array(Schema.String) }),
});

const FallowConfig = Schema.Struct({
  ignorePatterns: Schema.Array(Schema.String),
  ignoreDependencies: Schema.Array(Schema.String),
});

const readRepoFile = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8");

const fallow = decodeJson(FallowConfig, readRepoFile(".fallowrc.json"));

const excludedByBiome = () =>
  decodeJson(BiomeConfig, readRepoFile("biome.json"))
    .files.includes.filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => pattern.slice(1));

const topLevelOf = (pattern: string) => pattern.split("/")[0] ?? "";

const pointsOutsideRepo = (pattern: string) =>
  topLevelOf(pattern) !== "**" && !existsSync(join(REPO_ROOT, topLevelOf(pattern)));

describe("検査から外す設定は、消した最上位の dir と、消した依存を指さない", () => {
  test.each([
    [".oxlintrc.json の ignorePatterns", readOxlintConfig().ignorePatterns ?? []],
    ["biome.json の files.includes の否定", excludedByBiome()],
    [".fallowrc.json の ignorePatterns", fallow.ignorePatterns],
  ] as const)("%s は、どれも repo に在る dir か file から始まる", (_, patterns) => {
    expect(patterns.length).toBeGreaterThan(0);
    expect(patterns.filter(pointsOutsideRepo)).toEqual([]);
  });

  test("repo に無い dir から始まる除外は、消した物として見つかる", () => {
    expect(["no-such-dir/**", "web/dist/**", "**/dist"].filter(pointsOutsideRepo)).toEqual([
      "no-such-dir/**",
    ]);
  });

  test(".fallowrc.json の ignoreDependencies は、どれも package.json の依存である", () => {
    const { dependencies = {}, devDependencies = {} } = readPackageJson();
    const installed = Object.keys({ ...dependencies, ...devDependencies });
    expect(fallow.ignoreDependencies.filter((name) => !installed.includes(name))).toEqual([]);
  });
});
