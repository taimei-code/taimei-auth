import { ok as ensure } from "node:assert";
import { fieldOf } from "./ci-script";
import { type GitHubRepository, textOf } from "./github";

const GATES = ["candidate", "outside", "unjudged"] as const;
const COMMENTS_PER_PAGE = 100;
const WORKFLOW_USER = "github-actions[bot]";

export type Planned = Readonly<{
  number: number;
  head: string;
  gate: (typeof GATES)[number];
  notes: ReadonlyArray<string>;
}>;

export const textsOf = (json: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(json) && json.every((each) => typeof each === "string") ? json : undefined;

export const plannedOf = (text: string): Planned => {
  const json: unknown = JSON.parse(text);
  const number = fieldOf(json, "number");
  const gate = GATES.find((each) => each === fieldOf(json, "gate"));
  const notes = textsOf(fieldOf(json, "notes"));
  ensure(typeof number === "number", "渡された PR に number が無い");
  ensure(gate !== undefined && notes !== undefined, `渡された PR #${number} の形が違う`);
  return { number, head: textOf(json, "head"), gate, notes };
};

type Notice = Readonly<{ head: string; isJudged: boolean }>;

export const noticeMarkOf = ({ head, isJudged }: Notice) =>
  `<!-- dependabot-review: ${head} ${isJudged ? "judged" : "unjudged"} -->`;

export const isNoticed = async (
  github: GitHubRepository,
  number: number,
  notice: Notice,
  page = 1,
): Promise<boolean> => {
  const comments = await github(
    "GET",
    `/issues/${number}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`,
  );
  ensure(Array.isArray(comments), `PR #${number} の comment の一覧が配列でない`);
  const isNotice = (comment: unknown) =>
    fieldOf(fieldOf(comment, "user"), "login") === WORKFLOW_USER &&
    String(fieldOf(comment, "body")).startsWith(noticeMarkOf(notice));
  return (
    comments.some(isNotice) ||
    (comments.length === COMMENTS_PER_PAGE && (await isNoticed(github, number, notice, page + 1)))
  );
};
