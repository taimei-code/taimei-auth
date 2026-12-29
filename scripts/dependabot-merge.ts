import { env } from "node:process";
import { runReport } from "./ci-script";
import { gateOf } from "./dependabot-gate";
import { type Judgement, judgementOf, type Planned, plannedOf } from "./dependabot-review";
import { type GitHubRepository, githubRepository, requiredEnv } from "./github";

export const refusalOf = async (
  github: GitHubRepository,
  { number, head, gate }: Planned,
  { verdict }: Judgement,
  unread: string,
): Promise<string> => {
  if (gate !== "candidate") return "自動の merge の範囲の外である";
  if (verdict !== "APPROVE") return "判定が APPROVE でない";
  if (unread !== "0") return "判定に渡せなかった file がある";
  const latest = await gateOf(github, String(number));
  if (latest.kind !== "candidate") {
    return `判定の後で条件を満たさなくなった: ${latest.reasons[0].text.replaceAll(/\s+/g, " ")}`;
  }
  return latest.head === head ? "" : "判定の後に commit が変わった";
};

if (import.meta.main) {
  await runReport(async () => {
    const refusal = await refusalOf(
      githubRepository(),
      plannedOf(requiredEnv("PULL")),
      judgementOf(env.JUDGEMENT ?? ""),
      env.UNREAD ?? "",
    );
    console.log(refusal === "" ? "allowed=true" : `refusal=${refusal}`);
  });
}
