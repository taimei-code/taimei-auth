import { fieldOf } from "./ci-script";
import {
  DEPENDABOT,
  isCommitBy,
  isDependencyFile,
  loginOf,
  readCompared,
  readRequiredRuns,
} from "./dependabot-gate";
import { isRepairable, type Repair, REPAIR_APP } from "./dependabot-repair";
import { LABELS } from "./dependabot-review";
import { type GitHubRepository, listOf, textOf } from "./github";

const REPAIRED_LIMIT = 2;

export type Repairability =
  | Readonly<{ kind: "repair"; target: Pick<Repair, "branch" | "title" | "jobs"> }>
  | Readonly<{ kind: "wait" }>
  | Readonly<{ kind: "refused"; reason: string }>;

const WAIT = { kind: "wait" } as const;
const refused = (reason: string) => ({ kind: "refused", reason }) as const;

const refusalOfChange = ({ commits, files, unread }: Awaited<ReturnType<typeof readCompared>>) => {
  if (unread.length > 0) return unread.join("、");
  const others = commits.filter((commit) => !isCommitBy(DEPENDABOT, commit));
  if (!others.every((commit) => isCommitBy(REPAIR_APP, commit))) {
    return "Dependabot と自動の修復のほかの commit がある";
  }
  if (others.length >= REPAIRED_LIMIT) {
    return `自動の修復を ${others.length} 回したが、必須 check がまだ落ちている`;
  }
  const kept = files
    .map((file) => textOf(file, "filename"))
    .filter((path) => !isDependencyFile(path) && !isRepairable(path));
  return kept.length > 0 ? `修復の対象の外の file が変わる: ${kept.join("、")}` : undefined;
};

export const repairabilityOf = async (
  github: GitHubRepository,
  number: number,
  head: string,
): Promise<Repairability> => {
  const [pull, compared, required] = await Promise.all([
    github("GET", `/pulls/${number}`),
    readCompared(github, head),
    readRequiredRuns(github, head),
  ]);
  const failed = required.flatMap((check) => check.failed);
  if (failed.length === 0 || required.some(({ isUnfinished }) => isUnfinished)) return WAIT;
  const absent = required.filter(({ isAbsent }) => isAbsent).map(({ name }) => name);
  if (absent.length > 0) return refused(`必須 check ${absent.join("、")} が無い`);
  if (failed.some((run) => fieldOf(fieldOf(run, "app"), "slug") !== "github-actions")) {
    return refused("落ちた必須 check が GitHub Actions の物でない");
  }
  if (loginOf(pull, "user") !== DEPENDABOT) return refused("PR の作成者が Dependabot でない");
  if (listOf(pull, "labels").some((label) => fieldOf(label, "name") === LABELS.REPAIR_WRONG)) {
    return refused(`label ${LABELS.REPAIR_WRONG} が付いている`);
  }
  const reason = refusalOfChange(compared);
  if (reason !== undefined) return refused(reason);
  const mergeable = fieldOf(pull, "mergeable");
  if (mergeable === false) return refused("main と衝突している");
  if (mergeable !== true) return WAIT;
  return {
    kind: "repair",
    target: {
      branch: textOf(fieldOf(pull, "head"), "ref"),
      title: textOf(pull, "title"),
      jobs: failed.map((run) => ({ id: Number(fieldOf(run, "id")), name: textOf(run, "name") })),
    },
  };
};
