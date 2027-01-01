import { isUtf8 } from "node:buffer";
import { argv } from "node:process";
import { ciStep } from "./ci-script";
import {
  type Change,
  holdsClaudeToken,
  isRepairable,
  isTestFile,
  readChanges,
  repairAnswerOf,
  repairOf,
} from "./dependabot-repair";
import { fileAt, type GitHubRepository, githubRepository } from "./github";

const CHANGED_FILES_LIMIT = 30;
const CHANGED_BYTES_LIMIT = 500_000;
const REFUSAL_MAX_LENGTH = 600;
export const LOOSENING_WORDS = [
  "@ts-ignore",
  "@ts-nocheck",
  "@ts-expect-error",
  "biome-ignore",
  "oxlint-disable",
  "eslint-disable",
  "fallow-ignore",
  "as any",
  ".skip(",
  ".skip.",
  ".skipIf(",
  ".only(",
  ".only.",
  ".todo(",
  ".todoIf(",
  ".failing(",
  ".fixme(",
  "test.fail(",
  "test.if(",
  "it.if(",
  "describe.if(",
  "xit(",
  "xtest(",
  "xdescribe(",
  "testIgnore",
  "testMatch",
  "grepInvert",
  "grep:",
] as const;
const TEST_CALL = /\b(?:test|it)(?:\.\w+)*\s*\(/g;

const countOf = (text: string, word: string) =>
  text
    .split(word)
    .slice(0, -1)
    .filter((before) => !/^\w/.test(word) || !/\w$/.test(before)).length;

const testsIn = (text: string) => text.match(TEST_CALL)?.length ?? 0;

const isText = ({ content }: Change) => isUtf8(content) && !content.includes(0);

export const repairRefusalOf = async (
  github: GitHubRepository,
  head: string,
  changes: ReadonlyArray<Change>,
): Promise<string> => {
  if (changes.length === 0) return "直したと答えたが、変わった file が無い";
  const outside = changes.filter(({ path }) => !isRepairable(path));
  if (outside.length > 0) {
    return `直してよい path の外の file がある: ${outside.map(({ path }) => path).join("、")}`;
  }
  const bytes = changes.reduce((sum, { content }) => sum + content.byteLength, 0);
  if (changes.length > CHANGED_FILES_LIMIT || bytes > CHANGED_BYTES_LIMIT) {
    return `変更が大きすぎる: ${changes.length} file、${bytes} byte`;
  }
  const binary = changes.find((change) => !isText(change));
  if (binary !== undefined) return `文字でない file がある: ${binary.path}`;
  const removedTest = changes.find(({ path, status }) => status === "deleted" && isTestFile(path));
  if (removedTest !== undefined) return `試験の file を消している: ${removedTest.path}`;
  if (changes.some(({ path, content }) => holdsClaudeToken(`${path}\n${content.toString()}`))) {
    return "token の形の文字列がある";
  }
  const loosened = await Promise.all(
    changes.map(async ({ path, status, content }) => {
      const before = status === "modified" ? await fileAt(github, path, head) : "";
      const after = content.toString();
      return [
        ...LOOSENING_WORDS.filter((word) => countOf(after, word) > countOf(before, word)).map(
          (word) => `${path} に ${word} が増えている`,
        ),
        ...(isTestFile(path) && testsIn(after) < testsIn(before)
          ? [`${path} の試験の数が減っている`]
          : []),
      ];
    }),
  );
  return loosened.flat().length > 0 ? `検査を緩めている: ${loosened.flat().join("、")}` : "";
};

export const CHECK_REPAIR = ciStep({
  receives: { ANSWER: "mayBeEmpty", GITHUB_TOKEN: "required", REPAIR: "required" },
  returns: ["accepted", "refusal"],
});

if (import.meta.main) {
  await CHECK_REPAIR.run(async ({ ANSWER, REPAIR }) => {
    if (repairAnswerOf(ANSWER).outcome !== "repaired") {
      return { accepted: undefined, refusal: undefined };
    }
    const { head } = repairOf(REPAIR);
    const refusal = await repairRefusalOf(githubRepository(), head, await readChanges(argv[2]));
    return refusal === ""
      ? { accepted: "true", refusal: undefined }
      : {
          accepted: undefined,
          refusal: refusal.replaceAll(/\s+/g, " ").slice(0, REFUSAL_MAX_LENGTH),
        };
  });
}
