import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { AUTO_MERGE_DEPENDENCIES } from "../../scripts/auto-merge-dependencies";
import { decodeJson, decodeToml, decodeYaml, UnknownRecord } from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const SECONDS_PER_DAY = 86_400;

const Dependabot = Schema.Struct({
  updates: Schema.Array(
    Schema.Struct({
      "package-ecosystem": Schema.String,
      directory: Schema.optionalKey(Schema.String),
      cooldown: Schema.optionalKey(Schema.Unknown),
      groups: Schema.optionalKey(UnknownRecord),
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

describe("Dependabot の PR の分け方", () => {
  const groups = updates().find((update) => update["package-ecosystem"] === "bun")?.groups ?? {};

  test("自動で merge する依存は、表と同じ名前の、開発用の minor と patch だけの group に入る", () => {
    expect(groups["auto-merge"]).toEqual({
      "dependency-type": "development",
      patterns: [...AUTO_MERGE_DEPENDENCIES],
      "update-types": ["minor", "patch"],
    });
  });

  test("ほかの開発用の依存の group は、patterns に * だけを書き、最後に置く。Dependabot は、patterns の無い group を @types/* より優先する (dependabot-core#14576)", () => {
    expect(Object.keys(groups).at(-1)).toBe("dev-dependencies");
    expect(groups["dev-dependencies"]).toEqual({
      "dependency-type": "development",
      patterns: ["*"],
      "update-types": ["minor", "patch"],
    });
  });

  test("typescript と @effect/tsgo は major も一緒に上げる。@effect/tsgo は、対応する typescript の版を狭く決めている", () => {
    expect(groups.typescript).toEqual({ patterns: ["typescript", "@effect/tsgo"] });
  });

  test("互いの版を固定し合う alchemy の 2 つは、update-types の無い group で一緒に上げる。Dependabot は beta だけの更新を major・minor・patch のどれにも数えない", () => {
    expect(groups.alchemy).toEqual({ patterns: ["alchemy", "@alchemy.run/cloudflare"] });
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
