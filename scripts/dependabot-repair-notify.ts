import { argv } from "node:process";
import { ciStep } from "./ci-script";
import { assign, isOutdated, listed, writeNotice } from "./dependabot-notify";
import {
  isTestFile,
  readChanges,
  type Repair,
  type RepairAnswer,
  repairAnswerOf,
  repairOf,
} from "./dependabot-repair";
import { LABELS, noticeMarkOf } from "./dependabot-review";
import { type GitHubRepository, githubRepository } from "./github";

const RETRY_GUIDE = "もう一度直させるには、この comment を消して workflow を手で起動する。";

export type Published =
  | Readonly<{ commit: string; paths: ReadonlyArray<string> }>
  | Readonly<{ commit: undefined; refusal: string }>;

const failureOf = ({ outcome }: RepairAnswer, refusal: string) => {
  if (outcome === "gave_up") return "code は変えていない。";
  return refusal === "" ? "直した code を commit できなかった。run の log に原因がある。" : "";
};

export const notifyRepair = async (
  github: GitHubRepository,
  repair: Repair,
  answer: RepairAnswer,
  published: Published,
  { assignee, runUrl }: Readonly<{ assignee: string; runUrl: string }>,
) => {
  const { number, head } = repair;
  const link = `[今回の run](${runUrl})`;
  if (published.commit !== undefined) {
    const { commit, paths } = published;
    await writeNotice(
      github,
      number,
      LABELS.REPAIRED,
      [
        noticeMarkOf({ head, kind: "repaired" }),
        `**自動の修復: commit ${commit} を足した** (直す前の commit ${head})`,
        "",
        ...listed(answer.reasons),
        "",
        "変えた file:",
        "",
        ...listed(paths),
        "",
        paths.some(isTestFile)
          ? "**試験の file も変えた。** 試験を緩めていないかを先に見る。"
          : "試験の file は変えていない。",
        "",
        `CI が通れば、次の回に判定する。自動では merge しない。修正が誤りなら、label \`${LABELS.REPAIR_WRONG}\` を付ける。${link}`,
      ].join("\n"),
    );
    return;
  }
  const pull = await github("GET", `/pulls/${number}`);
  if (await isOutdated(github, pull, repair, "unrepaired")) return;
  await assign(github, number, assignee);
  await writeNotice(
    github,
    number,
    LABELS.NEEDS_HUMAN,
    [
      noticeMarkOf({ head, kind: "unrepaired" }),
      `**自動の修復: 直せない (人が見る)** (commit ${head})`,
      "",
      ...listed([
        ...answer.reasons,
        ...(published.refusal === "" ? [] : [`直した code を捨てた: ${published.refusal}`]),
      ]),
      "",
      `${failureOf(answer, published.refusal)}${RETRY_GUIDE}${link}`,
    ].join("\n"),
  );
};

export const NOTIFY_REPAIR = ciStep({
  receives: {
    ANSWER: "mayBeEmpty",
    ASSIGNEE: "required",
    COMMIT: "mayBeEmpty",
    GITHUB_TOKEN: "required",
    REFUSAL: "mayBeEmpty",
    REPAIR: "required",
    RUN_URL: "required",
  },
  returns: [],
});

if (import.meta.main) {
  await NOTIFY_REPAIR.run(async (received) => {
    await notifyRepair(
      githubRepository(),
      repairOf(received.REPAIR),
      repairAnswerOf(received.ANSWER),
      received.COMMIT === ""
        ? { commit: undefined, refusal: received.REFUSAL }
        : { commit: received.COMMIT, paths: (await readChanges(argv[2])).map(({ path }) => path) },
      { assignee: received.ASSIGNEE, runUrl: received.RUN_URL },
    );
    return {};
  });
}
