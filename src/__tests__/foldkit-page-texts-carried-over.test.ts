import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Node } from "typescript/unstable/ast";
import {
  isNoSubstitutionTemplateLiteral,
  isStringLiteral,
  isTemplateExpression,
} from "typescript/unstable/ast/is";

import { REPO_ROOT } from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";
import { withFixtureProject } from "./web-domain-structure-helpers";

const FOLDKIT_DIRECTORY = "/foldkit/";

const DOMAIN_FOLDKIT_GLOBS = [
  ":(glob)web/src/*/foldkit/*.ts",
  ":(glob)web/src/*/pages/foldkit/*.ts",
  ":(exclude)web/src/app",
  ":(exclude)web/src/shared",
];

const NON_ASCII = /[^\0-\x7F]/;

const textsIn = (root: Node): ReadonlySet<string> => {
  const texts = new Set<string>();
  const visit = (node: Node): void => {
    const written =
      isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)
        ? [node.text]
        : isTemplateExpression(node)
          ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)]
          : [];
    for (const text of written.filter((each) => NON_ASCII.test(each))) {
      texts.add(text);
    }
    node.forEachChild(visit);
  };
  visit(root);
  return texts;
};

const missingTexts = (pairs: ReadonlyArray<Readonly<{ old: string; new: string }>>) =>
  withFixtureProject(
    new Map(
      pairs.flatMap((pair, index) => [
        [`old-${index}.ts`, pair.old] as const,
        [`new-${index}.ts`, pair.new] as const,
      ]),
    ),
    (getSourceFile) =>
      Promise.all(
        pairs.map(async (_pair, index) => {
          const kept = textsIn(await getSourceFile(`new-${index}.ts`));
          return [...textsIn(await getSourceFile(`old-${index}.ts`))].filter(
            (text) => !kept.has(text),
          );
        }),
      ),
  );

const newFiles = new Set(repoFiles(":(glob)web/src/**/*.ts"));

const carriedOverPairs = repoFiles(...DOMAIN_FOLDKIT_GLOBS)
  .map((oldFile) => ({ oldFile, newFile: oldFile.replace(FOLDKIT_DIRECTORY, "/") }))
  .filter(({ newFile }) => newFiles.has(newFile));

const read = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8");

const TEXTS_CARRIED_BY_PARTS = [
  {
    newFile: "web/src/company/pages/Companies.ts",
    partFile: "web/src/membership/ownership-transfer.ts",
    text: "オーナーを委譲",
  },
];

const isCarriedByPart = (newFile: string, text: string) =>
  TEXTS_CARRIED_BY_PARTS.some((carried) => carried.newFile === newFile && carried.text === text);

describe("旧い画面の文言の比べ方", () => {
  test("新しい file に無い文言を返し、改行しない空白が普通の空白に変わっただけでも返す", async () => {
    const missing = await missingTexts([
      {
        old: `export const texts = ["保存", "5\\u00a0MB まで", \`\${1} を削除\`, "ascii only"];`,
        new: `export const texts = ["5 MB まで", \`\${2} を削除\`];`,
      },
    ]);
    expect(missing).toEqual([["保存", "5\u00a0MB まで"]]);
  });

  test("文言が残っていれば、書き方が escape でも template でも何も返さない", async () => {
    const missing = await missingTexts([
      {
        old: 'export const texts = ["5\u00a0MB まで", "保存"];',
        new: 'export const texts = ["5\\u00a0MB まで", `保存`];',
      },
    ]);
    expect(missing).toEqual([[]]);
  });
});

describe("Foldkit の画面から effect/ui の画面への文言の引き継ぎ", () => {
  test("domain の旧い file の文言は、どれも対の新しい file に 1 字違わず在る", async () => {
    expect(carriedOverPairs.length).toBeGreaterThan(0);
    const missing = await missingTexts(
      carriedOverPairs.map(({ oldFile, newFile }) => ({ old: read(oldFile), new: read(newFile) })),
    );
    expect(
      carriedOverPairs.flatMap(({ newFile }, index) =>
        (missing[index] ?? [])
          .filter((text) => !isCarriedByPart(newFile, text))
          .map((text) => `${newFile} に無い: ${JSON.stringify(text)}`),
      ),
    ).toEqual([]);
  });

  test("部品へ移した文言の表は、page の file に無く部品の file に在る、旧い file の文言だけを持つ", async () => {
    const carried = TEXTS_CARRIED_BY_PARTS.map((row) => ({
      ...row,
      oldFile: carriedOverPairs.find(({ newFile }) => newFile === row.newFile)?.oldFile,
    }));
    const absent = await missingTexts(
      carried.flatMap(({ oldFile, newFile, partFile }) => {
        const old = oldFile === undefined ? "" : read(oldFile);
        return [
          { old, new: read(newFile) },
          { old, new: read(partFile) },
        ];
      }),
    );
    expect(
      carried.map(({ text }, index) => ({
        missingFromPage: absent[index * 2]?.includes(text),
        missingFromPart: absent[index * 2 + 1]?.includes(text),
      })),
    ).toEqual(carried.map(() => ({ missingFromPage: true, missingFromPart: false })));
  });
});
