import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { readRepoFile, REPO_ROOT, repoFiles } from "./source-scan";

const CODE_FENCE = /^```[\s\S]*?^```/gm;
const MARKDOWN_LINK = /\]\(([^)\s]+)\)/g;
const EXTERNAL_OR_ANCHOR = /^(?:[a-z][a-z+.-]*:|#)/;
const DOCS_PATH_IN_CODE_SPAN = /`(docs\/[\w./-]+)`/g;
const CODE_PATH_IN_CODE_SPAN =
  /`((?:\.github|db|drizzle|e2e|infra|lint|management|packages|scripts|src|testing|web)\/[\w@./-]+\.\w+)`/g;

const DELETED_OR_BUILT_FILES = [
  "management/backfill-orphan-cleanup.ts",
  "packages/auth-client-non-production/compose.development.yml",
  "packages/auth-client-non-production/compose.template.yml",
  "scripts/docker-smoke.sh",
  "scripts/testing-image-smoke.sh",
  "scripts/typecheck.sh",
  "scripts/update-foldkit-reference.sh",
  "src/__tests__/testing-fragment.test.ts",
  "src/account/backfill-orphan-cleanup.ts",
  "src/index.ts",
  "src/redis.ts",
  "src/testing.ts",
  "testing/compose.development.yml",
  "testing/dev-environment-relay.ts",
  "testing/development-environment.env",
  "testing/feature-flag-catalog.ts",
  "testing/service-key.env",
  "web/dist/index.html",
  "web/src/CLAUDE.md",
];

const documents = (): string[] => repoFiles(":(glob)**/*.md");

const proseOf = (file: string): string => readRepoFile(file).replace(CODE_FENCE, "");

const linkTargetsOf = (file: string): string[] =>
  [...proseOf(file).matchAll(MARKDOWN_LINK)]
    .map(([, target = ""]) => target)
    .filter((target) => !EXTERNAL_OR_ANCHOR.test(target))
    .map((target) => normalize(join(dirname(file), target.split("#")[0] ?? "")));

const pathsIn = (file: string, pattern: RegExp): string[] =>
  [...proseOf(file).matchAll(pattern)].map(([, path = ""]) => path);

describe("文書が指す repo の file", () => {
  test("文書の相対 link は、repo に在る file か dir を指す (file を消した変更は、その file への link も消す)", () => {
    const broken = documents().flatMap((file) =>
      linkTargetsOf(file)
        .filter((target) => !existsSync(join(REPO_ROOT, target)))
        .map((target) => `${file} -> ${target}`),
    );

    expect(broken).toEqual([]);
  });

  test("文書の code の囲みに書いた docs/ の path は、repo に在る文書の path かその頭を指す", () => {
    const docs = repoFiles("docs");
    const broken = documents().flatMap((file) =>
      pathsIn(file, DOCS_PATH_IN_CODE_SPAN)
        .filter((path) => !docs.some((doc) => doc.startsWith(path)))
        .map((path) => `${file} -> ${path}`),
    );

    expect(broken).toEqual([]);
  });

  test("文書の code の囲みに書いた code の path は、repo に在るか、消した file と build の産物の一覧に在る (file を移した変更は、文書の path も替える)", () => {
    const files = new Set(repoFiles());
    const missing = documents()
      .flatMap((file) => pathsIn(file, CODE_PATH_IN_CODE_SPAN))
      .filter((path) => !files.has(path));

    expect([...new Set(missing)].toSorted()).toEqual(DELETED_OR_BUILT_FILES);
  });
});
