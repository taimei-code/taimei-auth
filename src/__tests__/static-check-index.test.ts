import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import taimeiPlugin, { deadAdrsCitedIn } from "../../lint/oxlint-plugin.mjs";
import { type OxlintConfig, readOxlintConfig } from "./config-invariant-helpers";
import { REPO_ROOT, repoFiles } from "./source-scan";

const RULE_NUMBER_REFERENCE = /CLAUDE\.md`? ルール ?[0-9]/;
const HEADING_REFERENCE = /([\w./-]*CLAUDE\.md)`?(?: の)?「([^」]+)」/g;
const HEADING = /^#{1,6} (.+)$/gm;
const LINT_RULE_NAME_OR_TEST_PATH = /taimei\/[a-z][a-z-]*|[\w./-]+\.test\.tsx?/g;
const RULE_DOCUMENT_BYTES_CEILING = 4531;

type RepoText = { readonly path: string; readonly text: string };

const repoTexts = (...pathspecs: string[]): RepoText[] =>
  repoFiles(...pathspecs)
    .filter((path) => lstatSync(join(REPO_ROOT, path), { throwIfNoEntry: false })?.isFile())
    .map((path) => ({ path, text: readFileSync(join(REPO_ROOT, path), "utf8") }));

const headingsOf = (path: string): string[] =>
  existsSync(join(REPO_ROOT, path))
    ? [...readFileSync(join(REPO_ROOT, path), "utf8").matchAll(HEADING)].map(([, heading]) =>
        (heading ?? "").trim(),
      )
    : [];

const missingHeadings = (texts: readonly RepoText[]): string[] =>
  texts.flatMap(({ path, text }) =>
    [...text.matchAll(HEADING_REFERENCE)]
      .filter(
        ([, document = "", heading = ""]) =>
          !resolvesTo({ path, text }, document).some((candidate) =>
            headingsOf(candidate).includes(heading),
          ),
      )
      .map(([reference]) => `${path}: ${reference}`),
  );

const ruleDocuments = (): RepoText[] => repoTexts(":(glob)**/CLAUDE.md");

const resolvesTo = (document: RepoText, mentioned: string): string[] => [
  normalize(mentioned),
  normalize(join(dirname(document.path), mentioned)),
];

const taimeiRuleNames = (rules: OxlintConfig["rules"] = {}): string[] =>
  Object.keys(rules).filter((name) => name.startsWith("taimei/"));

describe("規則の正本は違反した時の message と test 名で、CLAUDE.md は担保の写しを持たない (ADR-0027)", () => {
  test("CLAUDE.md は lint の rule 名と test file の path を書かない (型・lint・test が止める規則は、message と test 名が説明する)", () => {
    expect(
      ruleDocuments().flatMap(({ path, text }) =>
        [...text.matchAll(LINT_RULE_NAME_OR_TEST_PATH)].map(([copy]) => `${path}: ${copy}`),
      ),
    ).toEqual([]);
  });

  test("CLAUDE.md の合計 byte は上限以下 (規則を仕組みにして文を消した時だけ、上限を下げる)", () => {
    const documents = ruleDocuments();
    expect(documents.length).toBeGreaterThan(5);
    expect(
      documents.reduce((total, { text }) => total + Buffer.byteLength(text, "utf8"), 0),
    ).toBeLessThanOrEqual(RULE_DOCUMENT_BYTES_CEILING);
  });

  test("oxlint.config.mts は、lint の plugin が持つ rule をすべて error にする", () => {
    const { rules = {} } = readOxlintConfig();
    expect(taimeiRuleNames(rules).filter((name) => rules[name] === "error")).toEqual(
      Object.keys(taimeiPlugin.rules).map((name) => `taimei/${name}`),
    );
  });

  test("oxlint.config.mts の override は taimei の rule を持たない (override は merge されず、範囲の重なる override が有効化と例外を消すので、範囲と例外は表の行に書く)", () => {
    expect(
      (readOxlintConfig().overrides ?? []).flatMap(({ rules }) => taimeiRuleNames(rules)),
    ).toEqual([]);
  });

  test("文書への参照は CLAUDE.md の規則の番号でなく見出しで書く", () => {
    expect(
      repoTexts()
        .filter(({ text }) => RULE_NUMBER_REFERENCE.test(text))
        .map(({ path }) => path),
    ).toEqual([]);
  });

  test("CLAUDE.md の見出しへの参照は、その file に実在する見出しを指す", () => {
    expect(missingHeadings(repoTexts())).toEqual([]);
  });

  test("CLAUDE.md と同じ dir に、CLAUDE.md を指す相対 symlink の AGENTS.md がある", () => {
    const withoutAgents = repoFiles(":(glob)**/CLAUDE.md").filter((path) => {
      const agents = join(REPO_ROOT, dirname(path), "AGENTS.md");
      return !(
        lstatSync(agents, { throwIfNoEntry: false })?.isSymbolicLink() &&
        readlinkSync(agents) === "CLAUDE.md"
      );
    });
    expect(withoutAgents).toEqual([]);
  });

  test("追跡している AGENTS.md は、どれも symlink である (CLAUDE.md の無い dir に実 file の AGENTS.md を置かない)", () => {
    expect(
      repoFiles(":(glob)**/AGENTS.md").filter(
        (path) => !lstatSync(join(REPO_ROOT, path)).isSymbolicLink(),
      ),
    ).toEqual([]);
  });
});

test("repo は agent の skill を持たない (事前登録したアブレーションで、4 つの skill は書いた code の得点を上げなかった。ADR-0033)", () => {
  expect(repoFiles(":(glob).claude/skills/**")).toEqual([]);
});

test("oxlint が読まない設定・script・文書は、docs/adr に無い ADR と置き換え済みの ADR を案内しない (TypeScript は行 cited-adr-in-force が止める)", () => {
  expect(
    repoTexts()
      .filter(({ path }) => !/(?:\.m?tsx?|CHANGELOG\.md)$/.test(path))
      .flatMap(({ path, text }) =>
        deadAdrsCitedIn(text, REPO_ROOT).map((number) => `${path}: ADR-${number}`),
      ),
  ).toEqual([]);
});

test("文書が名指す lint の行は、どれも lint の plugin に在る", () => {
  const cited = repoTexts(":(glob)docs/**/*.md").flatMap(({ path, text }) =>
    [...text.matchAll(/`taimei\/([a-z-]+)`/g)].map(([, name = ""]) => ({ path, name })),
  );
  expect(cited.length).toBeGreaterThan(0);
  expect(cited.filter(({ name }) => !Object.hasOwn(taimeiPlugin.rules, name))).toEqual([]);
});

test("import の禁止は lint の表の行が持ち、oxlint.config.mts は no-restricted-imports と package の一覧を書かない (override は merge されず、範囲の重なる override が禁止を消す。ADR-0026)", () => {
  const config = readFileSync(join(REPO_ROOT, "oxlint.config.mts"), "utf8");
  expect(
    config.match(/no-restricted-imports|drizzle-orm|"pg"|@\/db\/|"next(\/[a-z]+)?"/g) ?? [],
  ).toEqual([]);
});
