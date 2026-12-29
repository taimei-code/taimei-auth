import { ok as ensure } from "node:assert";
import { fieldOf } from "./ci-script";
import { type GitHubRepository, textOf } from "./github";

const GATES = ["candidate", "outside", "unjudged"] as const;
const COMMENTS_PER_PAGE = 100;
export const LABELS = {
  APPROVE: "dependabot-approve",
  APPROVE_WRONG: "dependabot-approve-wrong",
  NEEDS_HUMAN: "dependabot-needs-human",
  REQUEST_CHANGES: "dependabot-request-changes",
} as const;
const WORKFLOW_USER = "github-actions[bot]";

export type Planned = Readonly<{
  number: number;
  head: string;
  gate: (typeof GATES)[number];
  notes: ReadonlyArray<string>;
}>;

const textsOf = (json: unknown): ReadonlyArray<string> | undefined =>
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

type Notice = Readonly<{ head: string; kind: "judged" | "unjudged" | "merged" }>;

export const noticeMarkOf = ({ head, kind }: Notice) =>
  `<!-- dependabot-review: ${head} ${kind} -->`;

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

const REASONS_LIMIT = 10;

export const VERDICTS = ["APPROVE", "NEEDS_HUMAN", "REQUEST_CHANGES"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type Judgement = Readonly<{ verdict: Verdict | undefined; reasons: ReadonlyArray<string> }>;

export const undecided = (reason: string): Judgement => ({ verdict: undefined, reasons: [reason] });

export const judgementOf = (output: string): Judgement => {
  if (output === "") {
    return undecided(
      "判定の job が答えを返さなかった (error、時間切れ、認証の期限切れ、利用枠の上限のどれか)",
    );
  }
  try {
    const json: unknown = JSON.parse(output);
    const verdict = VERDICTS.find((each) => each === fieldOf(json, "verdict"));
    const reasons = textsOf(fieldOf(json, "reasons"))?.filter((reason) => reason.trim() !== "");
    return verdict === undefined || reasons === undefined || reasons.length === 0
      ? undecided("判定の答えが、決めた形でない")
      : { verdict, reasons: reasons.slice(0, REASONS_LIMIT) };
  } catch {
    return undecided("判定の答えが JSON でない");
  }
};
