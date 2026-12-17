import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { REPO_ROOT, repoFiles } from "./source-scan";

const CODE_FENCE = /^```[\s\S]*?^```/gm;
const MARKDOWN_LINK = /\]\(([^)\s]+)\)/g;
const EXTERNAL_OR_ANCHOR = /^(?:[a-z][a-z+.-]*:|#)/;
const DOCS_PATH_IN_CODE_SPAN = /`(docs\/[\w./-]+)`/g;

const documents = (): string[] => repoFiles(":(glob)**/*.md", ":(exclude)repos/**");

const proseOf = (file: string): string =>
  readFileSync(join(REPO_ROOT, file), "utf8").replace(CODE_FENCE, "");

const linkTargetsOf = (file: string): string[] =>
  [...proseOf(file).matchAll(MARKDOWN_LINK)]
    .map(([, target = ""]) => target)
    .filter((target) => !EXTERNAL_OR_ANCHOR.test(target))
    .map((target) => normalize(join(dirname(file), target.split("#")[0] ?? "")));

const docsPathsOf = (file: string): string[] =>
  [...proseOf(file).matchAll(DOCS_PATH_IN_CODE_SPAN)].map(([, path = ""]) => path);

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
      docsPathsOf(file)
        .filter((path) => !docs.some((doc) => doc.startsWith(path)))
        .map((path) => `${file} -> ${path}`),
    );

    expect(broken).toEqual([]);
  });
});
