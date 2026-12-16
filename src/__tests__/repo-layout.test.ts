import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { Schema } from "effect";
import { decodeJson } from "./config-invariant-helpers";
import { REPO_ROOT, repoFiles } from "./source-scan";

const Journal = Schema.Struct({ entries: Schema.Array(Schema.Struct({ tag: Schema.String })) });

const journalTags = (): string[] =>
  decodeJson(Journal, readFileSync(join(REPO_ROOT, "drizzle/meta/_journal.json"), "utf8"))
    .entries.map(({ tag }) => tag)
    .toSorted();

const MANUAL_SQL_NAME = /^\d{4}_[a-z0-9_]+\.sql$/;

describe("drizzle の migration は、drizzle-kit が作った file と drizzle/manual/ の file だけである", () => {
  test("drizzle/ 直下の SQL は、どれも journal に載っている (手書きの SQL は db:migrate に流れないので、drizzle/manual/ に置き db:migrate-manual で流す)", () => {
    expect(
      repoFiles(":(glob)drizzle/*.sql")
        .map((path) => basename(path, ".sql"))
        .toSorted(),
    ).toEqual(journalTags());
  });

  test("drizzle/manual/ の SQL は NNNN_名前.sql で、流す順が名前で決まる", () => {
    expect(
      repoFiles(":(glob)drizzle/manual/*").filter((path) => !MANUAL_SQL_NAME.test(basename(path))),
    ).toEqual([]);
  });
});

describe("test の file は __tests__/ の中に置く", () => {
  test("src・web・db・packages・management・testing の test の file は、どれも __tests__/ の中にある", () => {
    expect(
      repoFiles(
        ":(glob)src/**/*.test.ts",
        ":(glob)web/**/*.test.ts",
        ":(glob)db/**/*.test.ts",
        ":(glob)packages/**/*.test.ts",
        ":(glob)management/**/*.test.ts",
        ":(glob)testing/**/*.test.ts",
      ).filter((path) => !path.includes("/__tests__/")),
    ).toEqual([]);
  });
});

const CODE_STRING_PASSED_TO_BUN = /\bbun\b[^']*?\s(-e|--eval|-p|--print)(?=[=\s'"]|$)/;

const COMMAND_SEPARATOR = /&&|\|\||[|;]/;

const passesCodeStringToBun = (command: string): boolean =>
  command.split(COMMAND_SEPARATOR).some((segment) => CODE_STRING_PASSED_TO_BUN.test(segment));

const shellCommandsOf = (text: string): ReadonlyArray<{ line: number; command: string }> =>
  text
    .split("\n")
    .reduce<ReadonlyArray<{ line: number; command: string }>>((commands, physical, index) => {
      const last = commands.at(-1);
      return last?.command.endsWith("\\") === true
        ? [
            ...commands.slice(0, -1),
            { line: last.line, command: `${last.command.slice(0, -1)} ${physical}` },
          ]
        : [...commands, { line: index + 1, command: physical }];
    }, []);

describe("image の中で走らせる TypeScript は testing/smoke/ の file に置く", () => {
  test("scripts/ の shell は、bun に code の文字列 (-e、--eval、-p、--print) を渡さない (文字列の TypeScript は型検査と lint に入らない)", () => {
    expect(
      repoFiles(":(glob)scripts/*.sh").flatMap((path) =>
        shellCommandsOf(readFileSync(join(REPO_ROOT, path), "utf8")).flatMap(({ line, command }) =>
          passesCodeStringToBun(command) ? [`${path}:${line}`] : [],
        ),
      ),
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
      ].map((text) => shellCommandsOf(text).some(({ command }) => passesCodeStringToBun(command))),
    ).toEqual([true, true, true, true, false, false, false, false]);
  });
});
