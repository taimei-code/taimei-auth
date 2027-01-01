import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { Schema } from "effect";
import {
  decodeJson,
  decodeJsonc,
  readOxlintConfig,
  readPackageJson,
} from "./config-invariant-helpers";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

test("git が無視する設定の file は追跡しない (型検査の手順が作る file を commit すると、元と食い違う)", () => {
  expect(
    execFileSync("git", ["ls-files", "--cached", "--ignored", "--exclude-standard"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    }),
  ).toBe("");
});

const Journal = Schema.Struct({ entries: Schema.Array(Schema.Struct({ tag: Schema.String })) });

const journalTags = (): string[] =>
  decodeJson(Journal, readRepoFile("drizzle/meta/_journal.json"))
    .entries.map(({ tag }) => tag)
    .toSorted();

describe("drizzle の migration は、drizzle-kit が作った file と drizzle/manual/ の file だけである", () => {
  test("drizzle/ 直下の SQL は、どれも journal に載っている (手書きの SQL は drizzle の migrator が流さないので、drizzle/manual/ に置く。db:migrate が migrator の後に流す)", () => {
    expect(
      repoFiles(":(glob)drizzle/*.sql")
        .map((path) => basename(path, ".sql"))
        .toSorted(),
    ).toEqual(journalTags());
  });

  test("drizzle/manual/ の SQL は NNNN_名前.sql で、流す順が名前で決まる", () => {
    expect(
      repoFiles(":(glob)drizzle/manual/*").filter(
        (path) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(basename(path)),
      ),
    ).toEqual([]);
  });

  test("drizzle/meta の snapshot は、journal の最後の migration の 1 枚だけである (bun run db:generate が古い物を消す)", () => {
    expect(repoFiles(":(glob)drizzle/meta/*_snapshot.json")).toEqual([
      `drizzle/meta/${journalTags().at(-1)?.slice(0, 4)}_snapshot.json`,
    ]);
  });
});

test("src・web・db・packages・management・testing の test の file は、どれも __tests__/ の中にある", () => {
  const roots = ["src", "web", "db", "packages", "management", "testing"];
  expect(
    repoFiles(...roots.map((root) => `:(glob)${root}/**/*.test.ts`)).filter(
      (path) => !path.includes("/__tests__/"),
    ),
  ).toEqual([]);
});

const CODE_STRING_PASSED_TO_BUN = /\bbun\b[^']*?\s(-e|--eval|-p|--print)(?=[=\s'"]|$)/;

const passesCodeStringToBun = (script: string): boolean =>
  script
    .replaceAll("\\\n", " ")
    .split(/\n|&&|\|\||[|;]/)
    .some((command) => CODE_STRING_PASSED_TO_BUN.test(command));

describe("image の中で走らせる TypeScript は testing/smoke/ の file に置く", () => {
  test("scripts/ の shell は、bun に code の文字列 (-e、--eval、-p、--print) を渡さない (文字列の TypeScript は型検査と lint に入らない)", () => {
    expect(
      repoFiles(":(glob)scripts/*.sh").filter((path) => passesCodeStringToBun(readRepoFile(path))),
    ).toEqual([]);
  });

  test("bun に渡す -e、--eval=、-p、--print と継続行の先の -e を見つけ、&&、|、; の先の別の command の -e や -p は見ない", () => {
    expect(
      [
        "bun -e 'console.log(1)'",
        "bun --eval='1'",
        "docker run x --entrypoint bun \"$image\" \\\n  -e 'code'",
        "compose exec -T taimei-auth bun -p '1'",
        "bun install && mkdir -p dist",
        "bun run build | grep -e ok",
        "bun x.ts; cp -p a b",
        'assert_in_image "bun の shim でない" \\\n  \'test "$(node -p "1")" = node\'',
      ].map(passesCodeStringToBun),
    ).toEqual([true, true, true, true, false, false, false, false]);
  });
});

const BiomeConfig = Schema.Struct({
  files: Schema.Struct({ includes: Schema.Array(Schema.String) }),
});

const FallowConfig = Schema.Struct({
  ignorePatterns: Schema.Array(Schema.String),
  ignoreDependencies: Schema.Array(Schema.String),
});

const fallow = decodeJsonc(FallowConfig, readRepoFile(".fallowrc.json"));

const excludedByBiome = () =>
  decodeJsonc(BiomeConfig, readRepoFile("biome.json"))
    .files.includes.filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => pattern.slice(1));

const pointsOutsideRepo = (pattern: string) => {
  const top = pattern.split("/")[0] ?? "";
  const isGenerated = readRepoFile(".gitignore").split("\n").includes(pattern);
  return top !== "**" && !isGenerated && !existsSync(join(REPO_ROOT, top));
};

describe("検査から外す設定は、消した最上位の dir と、消した依存を指さない", () => {
  test.each([
    ["oxlint.config.mts の ignorePatterns", readOxlintConfig().ignorePatterns ?? []],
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
