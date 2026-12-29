import { ok as ensure } from "node:assert";
import { env } from "node:process";
import { asInlineCode, fieldOf, runReport } from "./ci-script";
import { isNoticed, noticeMarkOf, type Planned, plannedOf, textsOf } from "./dependabot-review";
import { type GitHubRepository, githubRepository, listOf, requiredEnv, textOf } from "./github";

const REASONS_LIMIT = 10;
const REASON_MAX_LENGTH = 600;
const APPROVE_WRONG_LABEL = "dependabot-approve-wrong";
const NEEDS_HUMAN_LABEL = "dependabot-needs-human";
const REQUEST_CHANGES_LABEL = "dependabot-request-changes";

export const VERDICTS = ["APPROVE", "NEEDS_HUMAN", "REQUEST_CHANGES"] as const;
type Verdict = (typeof VERDICTS)[number];
const LABELS: Readonly<Record<Verdict, string>> = {
  APPROVE: "dependabot-approve",
  NEEDS_HUMAN: NEEDS_HUMAN_LABEL,
  REQUEST_CHANGES: REQUEST_CHANGES_LABEL,
};

type Judgement = Readonly<{ verdict: Verdict | undefined; reasons: ReadonlyArray<string> }>;

const undecided = (reason: string): Judgement => ({ verdict: undefined, reasons: [reason] });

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

const SCOPE = {
  candidate: "自動の merge の範囲の中である。",
  outside: "自動の merge の範囲の外である。",
  unjudged: "必須 check が落ちたので、AI の判定はしていない。check が通れば判定する。",
} as const satisfies Record<Planned["gate"], string>;

const listed = (texts: ReadonlyArray<string>) =>
  texts.map((text) => `- ${asInlineCode(text, REASON_MAX_LENGTH)}`);

export const commentOf = (
  { head, gate, notes }: Planned,
  { verdict, reasons }: Judgement,
  { coverage, runUrl }: Readonly<{ coverage: string; runUrl: string }>,
) =>
  [
    noticeMarkOf({ head, isJudged: gate !== "unjudged" }),
    `**判定: ${verdict ?? "なし (人が見る)"}** (commit ${head})`,
    "",
    ...listed(reasons),
    "",
    ...(coverage === "" ? [] : [`判定に渡した資料: ${coverage}。`, ""]),
    SCOPE[gate],
    "",
    ...listed(notes),
    "",
    `この判定では merge しない。\`APPROVE\` が誤りなら、label \`${APPROVE_WRONG_LABEL}\` を付ける。判定をやり直すには、この comment を消して workflow を手で起動する。[今回の run](${runUrl})`,
  ].join("\n");

export const notify = async (
  github: GitHubRepository,
  planned: Planned,
  judgement: Judgement,
  { assignee, ...run }: Readonly<{ assignee: string; coverage: string; runUrl: string }>,
) => {
  const { number, head } = planned;
  const pull = await github("GET", `/pulls/${number}`);
  if (
    fieldOf(pull, "state") !== "open" ||
    textOf(fieldOf(pull, "head"), "sha") !== head ||
    (await isNoticed(github, number, { head, isJudged: planned.gate !== "unjudged" }))
  ) {
    console.log(`#${number} は、閉じたか、head が変わったか、知らせた後なので、何も書かない`);
    return;
  }
  const assigned = await github("POST", `/issues/${number}/assignees`, { assignees: [assignee] });
  ensure(
    listOf(assigned, "assignees").some((user) => fieldOf(user, "login") === assignee),
    `#${number} に assignee ${assignee} を付けられない`,
  );
  const label = LABELS[judgement.verdict ?? "NEEDS_HUMAN"];
  const outdated = listOf(pull, "labels")
    .map((each) => textOf(each, "name"))
    .filter((name) => name !== label && [NEEDS_HUMAN_LABEL, REQUEST_CHANGES_LABEL].includes(name));
  for (const name of outdated) await github("DELETE", `/issues/${number}/labels/${name}`);
  await github("POST", `/issues/${number}/labels`, { labels: [label] });
  await github("POST", `/issues/${number}/comments`, {
    body: commentOf(planned, judgement, run),
  });
};

if (import.meta.main) {
  await runReport(async () => {
    const planned = plannedOf(requiredEnv("PULL"));
    const judgement =
      planned.gate === "unjudged"
        ? undecided("必須 check が落ちた")
        : judgementOf(env.JUDGEMENT ?? "");
    await notify(githubRepository(), planned, judgement, {
      assignee: requiredEnv("ASSIGNEE"),
      coverage: env.COVERAGE ?? "",
      runUrl: requiredEnv("RUN_URL"),
    });
  });
}
