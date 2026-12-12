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
