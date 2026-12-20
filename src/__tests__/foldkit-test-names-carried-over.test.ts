import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CallExpression, Node } from "typescript/unstable/ast";
import {
  isCallExpression,
  isIdentifier,
  isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression,
  isStringLiteral,
  isTemplateExpression,
} from "typescript/unstable/ast/is";

import { REPO_ROOT } from "./config-invariant-helpers";
import { repoFiles } from "./source-scan";
import { withFixtureProject } from "./web-domain-structure-helpers";

const FOLDKIT_TESTS_GLOB = ":(glob)web/**/__tests__/foldkit/*.test.ts";

const FOLDKIT_TESTS_DIRECTORY = "/__tests__/foldkit/";

const TEST_FUNCTIONS = new Set(["test", "it"]);

const rootIdentifierOf = (expression: Node): string | undefined => {
  if (isIdentifier(expression)) {
    return expression.text;
  }
  if (isPropertyAccessExpression(expression) || isCallExpression(expression)) {
    return rootIdentifierOf(expression.expression);
  }
  return undefined;
};

const TEMPLATE_HOLE = "{…}";

const titleOf = (call: CallExpression): string | undefined => {
  const [name] = call.arguments;
  if (name === undefined) {
    return undefined;
  }
  if (isStringLiteral(name) || isNoSubstitutionTemplateLiteral(name)) {
    return name.text;
  }
  return isTemplateExpression(name)
    ? name.head.text + name.templateSpans.map((span) => TEMPLATE_HOLE + span.literal.text).join("")
    : undefined;
};

const testNamesIn = (root: Node): string[] => {
  const names: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node)) {
      const title = titleOf(node);
      if (TEST_FUNCTIONS.has(rootIdentifierOf(node.expression) ?? "") && title !== undefined) {
        names.push(title);
      }
    }
    node.forEachChild(visit);
  };
  visit(root);
  return names;
};

const testNamesOfEach = (sources: ReadonlyMap<string, string>) =>
  withFixtureProject(sources, async (getSourceFile) => {
    const names = new Map<string, string[]>();
    for (const path of sources.keys()) {
      names.set(path, testNamesIn(await getSourceFile(path)));
    }
    return names;
  });

const countsOf = (names: readonly string[]) =>
  names.reduce(
    (counts, name) => counts.set(name, (counts.get(name) ?? 0) + 1),
    new Map<string, number>(),
  );

const missingNames = (oldNames: readonly string[], newNames: readonly string[]) => {
  const newCounts = countsOf(newNames);
  return [...countsOf(oldNames)].flatMap(([name, count]) =>
    count > (newCounts.get(name) ?? 0) ? [name] : [],
  );
};

const testNamesMissingFrom = async (oldSource: string, newSource: string) => {
  const names = await testNamesOfEach(
    new Map([
      ["old.test.ts", oldSource],
      ["new.test.ts", newSource],
    ]),
  );
  return missingNames(names.get("old.test.ts") ?? [], names.get("new.test.ts") ?? []);
};

const oldTestFiles = repoFiles(FOLDKIT_TESTS_GLOB);

const effectUiTestFiles = new Set(repoFiles(":(glob)web/**/__tests__/*.test.ts"));

const newFileOf = (oldFile: string) => oldFile.replace(FOLDKIT_TESTS_DIRECTORY, "/__tests__/");

const carriedOverPairs = oldTestFiles
  .map((oldFile) => ({ oldFile, newFile: newFileOf(oldFile) }))
  .filter(({ newFile }) => effectUiTestFiles.has(newFile));

const readRepoFile = (file: string) => readFileSync(join(REPO_ROOT, file), "utf8");

describe("旧い試験の名前の比べ方", () => {
  const OLD_SOURCE = `
    import { describe, expect, test, it } from "bun:test";
    describe("まとまり", () => {
      test("1 本目", () => {});
      it("2 本目", () => {});
      test.each([1, 2])("each の %s 本目", () => {});
      test.each([1])(\`template の名前\`, () => {});
    });
  `;

  test("新しい file が旧い file の test の名前を 1 つ消すと、消えた名前を返す", async () => {
    const newSource = OLD_SOURCE.replace('test("1 本目", () => {});', "");
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource)).toEqual(["1 本目"]);
  });

  test("it・test.each・template literal の名前も、消えたら返す", async () => {
    const newSource = OLD_SOURCE.replace('it("2 本目", () => {});', "")
      .replace('test.each([1, 2])("each の %s 本目", () => {});', "")
      .replace("test.each([1])(`template の名前`, () => {});", "");
    expect(await testNamesMissingFrom(OLD_SOURCE, newSource)).toEqual([
      "2 本目",
      "each の %s 本目",
      "template の名前",
    ]);
  });

  test("変数を埋めた template literal の名前も、変数の場所を伏せた形で比べ、消えたら返す", async () => {
    const generated = `for (const label of labels) { test(\`\${label}が失敗すると、\${label}の失敗になる\`, () => {}); }`;
    expect(await testNamesMissingFrom(generated, "")).toEqual(["{…}が失敗すると、{…}の失敗になる"]);
    expect(await testNamesMissingFrom(generated, generated.replaceAll("label", "kind"))).toEqual(
      [],
    );
  });

  test("同じ名前の test が 2 本あるうち 1 本を消しても、消えたと返す", async () => {
    const twice = 'test("同名", () => {}); test("同名", () => {});';
    expect(await testNamesMissingFrom(twice, 'test("同名", () => {});')).toEqual(["同名"]);
  });

  test("名前がすべて残っていれば、何も返さない", async () => {
    expect(
      await testNamesMissingFrom(OLD_SOURCE, `${OLD_SOURCE}\ntest("足した", () => {});`),
    ).toEqual([]);
  });
});

describe("Foldkit の試験から effect/ui の試験への引き継ぎ", () => {
  test("旧い試験と新しい試験が両方ある組が、1 組以上ある", () => {
    expect(carriedOverPairs.length).toBeGreaterThan(0);
  });

  test("旧い file の test の名前は、どれも対の新しい file に在る", async () => {
    const sources = new Map(
      carriedOverPairs.flatMap(({ oldFile, newFile }) => [
        [oldFile, readRepoFile(oldFile)] as const,
        [newFile, readRepoFile(newFile)] as const,
      ]),
    );
    const names = await testNamesOfEach(sources);
    expect(
      carriedOverPairs.flatMap(({ oldFile, newFile }) =>
        missingNames(names.get(oldFile) ?? [], names.get(newFile) ?? []).map(
          (name) => `${newFile} に無い: ${name}`,
        ),
      ),
    ).toEqual([]);
  });
});
