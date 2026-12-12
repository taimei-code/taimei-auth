import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Schema } from "effect";
import { decodeJson, decodeToml, decodeYaml, REPO_ROOT } from "./config-invariant-helpers";

const SECONDS_PER_DAY = 86_400;

const read = (path: string) => readFileSync(join(REPO_ROOT, path), "utf8");

const Dependabot = Schema.Struct({
  updates: Schema.Array(
    Schema.Struct({
      "package-ecosystem": Schema.String,
      directory: Schema.optionalKey(Schema.String),
      cooldown: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});

const MinimumReleaseAge = Schema.Struct({
  install: Schema.Struct({ minimumReleaseAge: Schema.Finite }),
});

const BunfigExcludes = Schema.Struct({
  install: Schema.optionalKey(
    Schema.Struct({
      minimumReleaseAgeExcludes: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
});

const TrustedDependencies = Schema.Struct({
  trustedDependencies: Schema.optionalKey(Schema.Unknown),
});

const readUpdates = () => decodeYaml(Dependabot, read(".github/dependabot.yml")).updates;

const readMinimumReleaseAge = () =>
  decodeToml(MinimumReleaseAge, read("bunfig.toml")).install.minimumReleaseAge;

describe("Dependabot の cooldown invariant", () => {
  test("bun の cooldown は、bunfig.toml の minimumReleaseAge と同じ日数だけを持つ (ADR-0009)", () => {
    const bunCooldowns = readUpdates()
      .filter((update) => update["package-ecosystem"] === "bun")
      .map(({ cooldown }) => cooldown);

    expect(bunCooldowns.length).toBeGreaterThan(0);
    expect(bunCooldowns).toEqual(
      bunCooldowns.map(() => ({ "default-days": readMinimumReleaseAge() / SECONDS_PER_DAY })),
    );
  });

  test("minimumReleaseAge は 7 日である。悪性の版は公開から 7 日以内に yank されてきた (ADR-0009)", () => {
    expect(readMinimumReleaseAge()).toBe(7 * SECONDS_PER_DAY);
  });

  test("bun の update が、repo の root の directory (/) を対象にする", () => {
    expect(
      readUpdates()
        .filter((update) => update["package-ecosystem"] === "bun")
        .map((update) => update.directory),
    ).toContain("/");
  });

  test("npm の update を置かない。Dependabot の npm は package.json だけを変え、bun.lock を変えないので、CI の frozen-lockfile の install を通らない (ADR-0009)", () => {
    expect(readUpdates().map((update) => update["package-ecosystem"])).not.toContain("npm");
  });
});

describe("依存の追加の守り", () => {
  test("lifecycle script を許す依存は無く、検証の library を公開から 7 日の待ちの例外にしていない", () => {
    const manifest = decodeJson(TrustedDependencies, read("package.json"));
    expect(manifest.trustedDependencies).toEqual([]);

    const bunfig = decodeToml(BunfigExcludes, read("bunfig.toml"));
    expect(bunfig.install?.minimumReleaseAgeExcludes ?? []).not.toContain("@simplewebauthn/server");
  });

  test("bunfig.toml は、公開から 7 日の待ちの例外 (minimumReleaseAgeExcludes) を持たない (ADR-0009)", () => {
    const bunfig = decodeToml(BunfigExcludes, read("bunfig.toml"));
    expect(bunfig.install?.minimumReleaseAgeExcludes ?? []).toEqual([]);
  });
});
