import { ok as ensure } from "node:assert";
import { fieldOf } from "./ci-script";
import { type GitHubRepository, textOf } from "./github";

const GATES = ["candidate", "outside", "unjudged"] as const;
const COMMENTS_PER_PAGE = 100;
export const LABELS = {
  APPROVE: "dependabot-approve",
  APPROVE_WRONG: "dependabot-approve-wrong",
  NEEDS_HUMAN: "dependabot-needs-human",
  REPAIR_WRONG: "dependabot-repair-wrong",
  REPAIRED: "dependabot-repaired",
  REQUEST_CHANGES: "dependabot-request-changes",
} as const;
const WORKFLOW_USER = "github-actions[bot]";

export type Selected = Readonly<{
  number: number;
  head: string;
  notes: ReadonlyArray<string>;
}>;
export type Planned = Selected & Readonly<{ gate: (typeof GATES)[number] }>;

const textsOf = (json: unknown): ReadonlyArray<string> | undefined =>
  Array.isArray(json) && json.every((each) => typeof each === "string") ? json : undefined;

export const selectedOf = (json: unknown): Selected => {
  const number = fieldOf(json, "number");
  const notes = textsOf(fieldOf(json, "notes"));
  ensure(typeof number === "number", "渡された PR に number が無い");
  ensure(notes !== undefined, `渡された PR #${number} の形が違う`);
  return { number, head: textOf(json, "head"), notes };
};

export const plannedOf = (text: string): Planned => {
  const json: unknown = JSON.parse(text);
  const selected = selectedOf(json);
  const gate = GATES.find((each) => each === fieldOf(json, "gate"));
  ensure(gate !== undefined, `渡された PR #${selected.number} の形が違う`);
  return { ...selected, gate };
};

const NOTICE_KINDS = ["judged", "unjudged", "merged", "repaired", "unrepaired"] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

export const noticeMarkOf = ({ head, kind }: Readonly<{ head: string; kind: NoticeKind }>) =>
  `<!-- dependabot-review: ${head} ${kind} -->`;

export const noticedKinds = async (
  github: GitHubRepository,
  number: number,
  head: string,
  page = 1,
): Promise<ReadonlySet<NoticeKind>> => {
  const comments = await github(
    "GET",
    `/issues/${number}/comments?per_page=${COMMENTS_PER_PAGE}&page=${page}`,
  );
  ensure(Array.isArray(comments), `PR #${number} の comment の一覧が配列でない`);
  const written = comments
    .filter((comment) => fieldOf(fieldOf(comment, "user"), "login") === WORKFLOW_USER)
    .map((comment) => String(fieldOf(comment, "body")));
  const kinds = NOTICE_KINDS.filter((kind) =>
    written.some((body) => body.startsWith(noticeMarkOf({ head, kind }))),
  );
  return new Set([
    ...kinds,
    ...(comments.length === COMMENTS_PER_PAGE
      ? await noticedKinds(github, number, head, page + 1)
      : []),
  ]);
};

const REASONS_LIMIT = 10;
const UNANSWERED = {
  判定: "判定の job が答えを返さなかった (error、時間切れ、認証の期限切れ、利用枠の上限のどれか)",
  修復: "修復の job が途中で落ちた (log の取得の失敗、時間切れ、認証の期限切れ、利用枠の上限、直した file の検査のどれか)。run の log に原因がある",
} as const;

export const VERDICTS = ["APPROVE", "NEEDS_HUMAN", "REQUEST_CHANGES"] as const;
export type Verdict = (typeof VERDICTS)[number];

export type Judgement = Readonly<{ verdict: Verdict | undefined; reasons: ReadonlyArray<string> }>;

export const undecided = (reason: string): Judgement => ({ verdict: undefined, reasons: [reason] });

export const answerOf = <Value extends string>(
  asked: keyof typeof UNANSWERED,
  field: string,
  values: ReadonlyArray<Value>,
  output: string,
): Readonly<{ value: Value | undefined; reasons: ReadonlyArray<string> }> => {
  const unanswered = (reason: string) => ({ value: undefined, reasons: [reason] });
  if (output === "") return unanswered(UNANSWERED[asked]);
  try {
    const json: unknown = JSON.parse(output);
    const value = values.find((each) => each === fieldOf(json, field));
    const reasons = textsOf(fieldOf(json, "reasons"))?.filter((reason) => reason.trim() !== "");
    return value === undefined || reasons === undefined || reasons.length === 0
      ? unanswered(`${asked}の答えが、決めた形でない`)
      : { value, reasons: reasons.slice(0, REASONS_LIMIT) };
  } catch {
    return unanswered(`${asked}の答えが JSON でない`);
  }
};

export const judgementOf = (output: string): Judgement => {
  const { value, reasons } = answerOf("判定", "verdict", VERDICTS, output);
  return { verdict: value, reasons };
};
