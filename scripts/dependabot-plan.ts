import { ok as ensure } from "node:assert";
import { annotate, ciStep, fieldOf } from "./ci-script";
import { DEPENDABOT, type Gate, gateOf } from "./dependabot-gate";
import type { Repair } from "./dependabot-repair";
import { repairabilityOf } from "./dependabot-repair-plan";
import { noticedKinds, type Planned } from "./dependabot-review";
import { type GitHubRepository, githubRepository, textOf } from "./github";

const JUDGED_PER_RUN = 5;
const MERGED_PER_RUN = 1;
const REPAIRED_PER_RUN = 2;
const LISTED_PULLS_LIMIT = 100;
const NOTES_LIMIT = 10;
const NOTE_MAX_LENGTH = 300;

const notesOf = (gate: Gate) => {
  const texts = gate.kind === "candidate" ? [] : gate.reasons.map(({ text }) => text);
  return [
    ...texts.slice(0, NOTES_LIMIT).map((text) => text.slice(0, NOTE_MAX_LENGTH)),
    ...(texts.length > NOTES_LIMIT ? [`ほか ${texts.length - NOTES_LIMIT} 件`] : []),
  ];
};

const planOne = async (
  github: GitHubRepository,
  isRepairing: boolean,
  number: number,
): Promise<Planned | Repair | undefined> => {
  const head = textOf(fieldOf(await github("GET", `/pulls/${number}`), "head"), "sha");
  const noticed = await noticedKinds(github, number, head);
  if (noticed.has("judged")) return undefined;
  const gate = await gateOf(github, String(number));
  const planned = { number, head, notes: notesOf(gate) };
  if (gate.kind === "candidate") {
    return gate.head === head ? { ...planned, gate: "candidate" } : undefined;
  }
  if (gate.reasons.every(({ rule }) => rule === "stale")) return undefined;
  if (gate.checks === "passed") return { ...planned, gate: "outside" };
  if (gate.checks !== "failed") return undefined;
  if (noticed.has("repaired") || noticed.has("unrepaired")) return undefined;
  const repairability = isRepairing
    ? await repairabilityOf(github, number, head).catch((error: unknown) => {
        console.error(annotate(`#${number} を直せるかを調べられない: ${String(error)}`));
        return { kind: "wait" } as const;
      })
    : undefined;
  if (repairability?.kind === "wait") return undefined;
  if (repairability?.kind === "repair") return { ...planned, ...repairability.target };
  if (noticed.has("unjudged")) return undefined;
  const refusals =
    repairability === undefined ? [] : [`自動の修復をしない: ${repairability.reason}`];
  return { ...planned, notes: [...refusals, ...planned.notes], gate: "unjudged" };
};

type Plan = Readonly<{ pulls: ReadonlyArray<Planned>; repairs: ReadonlyArray<Repair> }>;

export const planOf = async (github: GitHubRepository, isRepairing: boolean): Promise<Plan> => {
  const listed = await github(
    "GET",
    `/issues?creator=${encodeURIComponent(DEPENDABOT)}&state=open&per_page=${LISTED_PULLS_LIMIT}`,
  );
  ensure(Array.isArray(listed), "Dependabot の PR の一覧が配列でない");
  ensure(listed.length < LISTED_PULLS_LIMIT, "Dependabot の PR をすべては読めない");
  const numbers = listed
    .map((issue: unknown) => fieldOf(issue, "number"))
    .filter((number) => typeof number === "number")
    .toSorted((a, b) => a - b);
  const planned: Planned[] = [];
  const repairs: Repair[] = [];
  for (const number of numbers) {
    const each = await planOne(github, isRepairing, number);
    if (each === undefined) continue;
    if ("gate" in each) planned.push(each);
    else repairs.push(each);
  }
  const inGate = (gate: Planned["gate"]) => planned.filter((each) => each.gate === gate);
  return {
    pulls: [
      ...inGate("unjudged"),
      ...[...inGate("candidate").slice(0, MERGED_PER_RUN), ...inGate("outside")].slice(
        0,
        JUDGED_PER_RUN,
      ),
    ],
    repairs: repairs.slice(0, REPAIRED_PER_RUN),
  };
};

export const PLAN = ciStep({
  receives: { DEPENDABOT_REPAIR: "mayBeEmpty", GITHUB_TOKEN: "required" },
  returns: ["pulls", "repairs"],
});

if (import.meta.main) {
  await PLAN.run(async ({ DEPENDABOT_REPAIR }) => {
    const { pulls, repairs } = await planOf(githubRepository(), DEPENDABOT_REPAIR === "on");
    return { pulls: JSON.stringify(pulls), repairs: JSON.stringify(repairs) };
  });
}
