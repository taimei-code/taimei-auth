import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { decodeJson, decodeToml, decodeYaml } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const SECONDS_PER_DAY = 86_400;

const Dependabot = Schema.Struct({
  updates: Schema.Array(
    Schema.Struct({
      "package-ecosystem": Schema.String,
      directory: Schema.optionalKey(Schema.String),
      cooldown: Schema.optionalKey(Schema.Unknown),
    }),
  ),
});

const Bunfig = Schema.Struct({
  install: Schema.Struct({
    minimumReleaseAge: Schema.Finite,
    minimumReleaseAgeExcludes: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
});

const TrustedDependencies = Schema.Struct({
  trustedDependencies: Schema.optionalKey(Schema.Unknown),
});

const updates = () => decodeYaml(Dependabot, readRepoFile(".github/dependabot.yml")).updates;
const install = () => decodeToml(Bunfig, readRepoFile("bunfig.toml")).install;

describe("Dependabot の cooldown invariant", () => {
  test("minimumReleaseAge は 7 日で (悪性の版は公開から 7 日以内に yank されてきた)、bun の cooldown も同じ日数だけを持つ (ADR-0009)", () => {
    const bunCooldowns = updates()
      .filter((update) => update["package-ecosystem"] === "bun")
      .map(({ cooldown }) => cooldown);

    expect(install().minimumReleaseAge).toBe(7 * SECONDS_PER_DAY);
    expect(bunCooldowns.length).toBeGreaterThan(0);
    expect(bunCooldowns).toEqual(bunCooldowns.map(() => ({ "default-days": 7 })));
  });

  test("bun の update が、repo の root の directory (/) を対象にする", () => {
    expect(
      updates()
        .filter((update) => update["package-ecosystem"] === "bun")
        .map((update) => update.directory),
    ).toContain("/");
  });

  test("npm の update を置かない。Dependabot の npm は package.json だけを変え、bun.lock を変えないので、CI の frozen-lockfile の install を通らない (ADR-0009)", () => {
    expect(updates().map((update) => update["package-ecosystem"])).not.toContain("npm");
  });
});

describe("依存の追加の守り", () => {
  test("lifecycle script を許す依存は無く、公開から 7 日の待ちの例外 (minimumReleaseAgeExcludes) も持たない (ADR-0009)", () => {
    expect(
      decodeJson(TrustedDependencies, readRepoFile("package.json")).trustedDependencies,
    ).toEqual([]);
    expect(install().minimumReleaseAgeExcludes ?? []).toEqual([]);
  });
});
