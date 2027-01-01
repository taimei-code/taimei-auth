import { ok as ensure } from "node:assert";
import { asInlineCode, ciStep, fieldOf } from "./ci-script";
import {
  type Judgement,
  judgementOf,
  LABELS,
  noticedKinds,
  type NoticeKind,
  noticeMarkOf,
  type Planned,
  plannedOf,
  type Selected,
  undecided,
} from "./dependabot-review";
import { type GitHubRepository, githubRepository, listOf, textOf } from "./github";

const REASON_MAX_LENGTH = 600;

const SCOPE = {
  candidate: "自動の merge の範囲の中である。",
  outside: "自動の merge の範囲の外である。",
  unjudged: "必須 check が落ちたので、AI の判定はしていない。check が通れば判定する。",
} as const satisfies Record<Planned["gate"], string>;

type Run = Readonly<{ coverage: string; merge: MergeJob; runUrl: string }>;
type MergeJob = Readonly<{ result: string; refusal: string }>;

const WRONG_GUIDE = `\`APPROVE\` が誤りなら、label \`${LABELS.APPROVE_WRONG}\` を付ける。`;
const RETRY_GUIDE = "判定をやり直すには、この comment を消して workflow を手で起動する。";

const mergeOutcomeOf = ({ result, refusal }: MergeJob) => {
  if (result === "skipped") return "この判定では merge しない。";
  return result === "success" && refusal !== ""
    ? `自動の merge をしなかった: ${asInlineCode(refusal, REASON_MAX_LENGTH)}。`
    : "自動の merge に失敗した。人が merge する。";
};

export const listed = (texts: ReadonlyArray<string>) =>
  texts.map((text) => `- ${asInlineCode(text, REASON_MAX_LENGTH)}`);

export const commentOf = (
  kind: NoticeKind,
  { head, gate, notes }: Planned,
  { verdict, reasons }: Judgement,
  { coverage, merge, runUrl }: Run,
) =>
  [
    noticeMarkOf({ head, kind }),
    `**判定: ${verdict ?? "なし (人が見る)"}** (commit ${head})`,
    "",
    ...listed(reasons),
    "",
    ...(coverage === "" ? [] : [`判定に渡した資料: ${coverage}。`, ""]),
    SCOPE[gate],
    "",
    ...listed(notes),
    "",
    [
      kind === "merged"
        ? "自動で merge した。CI を通ると本番に出る。"
        : `${mergeOutcomeOf(merge)}${RETRY_GUIDE}`,
      WRONG_GUIDE,
      `[今回の run](${runUrl})`,
    ].join(""),
  ].join("\n");

export const assign = async (github: GitHubRepository, number: number, assignee: string) => {
  const assigned = await github("POST", `/issues/${number}/assignees`, { assignees: [assignee] });
  ensure(
    listOf(assigned, "assignees").some((user) => fieldOf(user, "login") === assignee),
    `#${number} に assignee ${assignee} を付けられない`,
  );
};

export const writeNotice = async (
  github: GitHubRepository,
  number: number,
  label: (typeof LABELS)[keyof typeof LABELS],
  body: string,
) => {
  await github("POST", `/issues/${number}/labels`, { labels: [label] });
  await github("POST", `/issues/${number}/comments`, { body });
};

export const isOutdated = async (
  github: GitHubRepository,
  pull: unknown,
  { number, head }: Selected,
  kind: NoticeKind,
) => {
  const outdated =
    (fieldOf(pull, "state") !== "open" && kind !== "merged") ||
    textOf(fieldOf(pull, "head"), "sha") !== head ||
    (await noticedKinds(github, number, head)).has(kind);
  if (outdated) {
    console.log(`#${number} は、閉じたか、head が変わったか、知らせた後なので、何も書かない`);
  }
  return outdated;
};

export const notify = async (
  github: GitHubRepository,
  planned: Planned,
  judgement: Judgement,
  assignee: string,
  run: Run,
) => {
  const { number } = planned;
  const pull = await github("GET", `/pulls/${number}`);
  const isMerged =
    run.merge.result !== "skipped" &&
    fieldOf(pull, "merged") === true &&
    fieldOf(fieldOf(pull, "merged_by"), "type") === "Bot";
  const judgedKind = planned.gate === "unjudged" ? "unjudged" : "judged";
  const kind = isMerged ? "merged" : judgedKind;
  if (await isOutdated(github, pull, planned, kind)) return;
  await assign(github, number, assignee);
  await writeNotice(
    github,
    number,
    LABELS[judgement.verdict ?? "NEEDS_HUMAN"],
    commentOf(kind, planned, judgement, run),
  );
};

export const NOTIFY_JUDGEMENT = ciStep({
  receives: {
    ASSIGNEE: "required",
    COVERAGE: "mayBeEmpty",
    GITHUB_TOKEN: "required",
    JUDGEMENT: "mayBeEmpty",
    MERGE_REFUSAL: "mayBeEmpty",
    MERGE_RESULT: "required",
    PULL: "required",
    RUN_URL: "required",
  },
  returns: [],
});

if (import.meta.main) {
  await NOTIFY_JUDGEMENT.run(async (received) => {
    const planned = plannedOf(received.PULL);
    const judgement =
      planned.gate === "unjudged"
        ? undecided("必須 check が落ちた")
        : judgementOf(received.JUDGEMENT);
    await notify(githubRepository(), planned, judgement, received.ASSIGNEE, {
      merge: { result: received.MERGE_RESULT, refusal: received.MERGE_REFUSAL },
      coverage: received.COVERAGE,
      runUrl: received.RUN_URL,
    });
    return {};
  });
}
