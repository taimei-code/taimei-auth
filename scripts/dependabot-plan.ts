import { ok as ensure } from "node:assert";
import { fieldOf, runReport } from "./ci-script";
import { DEPENDABOT, type Gate, gateOf } from "./dependabot-gate";
import { isNoticed, type Planned } from "./dependabot-review";
import { type GitHubRepository, githubRepository, textOf } from "./github";

const JUDGED_PER_RUN = 5;
const MERGED_PER_RUN = 1;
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

const planOne = async (github: GitHubRepository, number: number): Promise<Planned | undefined> => {
  const head = textOf(fieldOf(await github("GET", `/pulls/${number}`), "head"), "sha");
  if (await isNoticed(github, number, { head, kind: "judged" })) return undefined;
  const gate = await gateOf(github, String(number));
  const planned = { number, head, notes: notesOf(gate) };
  if (gate.kind === "candidate") {
    return gate.head === head ? { ...planned, gate: "candidate" } : undefined;
  }
  if (gate.reasons.every(({ rule }) => rule === "stale")) return undefined;
  if (gate.checks === "passed") return { ...planned, gate: "outside" };
  const isWaiting =
    gate.checks !== "failed" || (await isNoticed(github, number, { head, kind: "unjudged" }));
  return isWaiting ? undefined : { ...planned, gate: "unjudged" };
};

export const planOf = async (github: GitHubRepository): Promise<ReadonlyArray<Planned>> => {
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
  for (const number of numbers) {
    const each = await planOne(github, number);
    if (each !== undefined) planned.push(each);
  }
  const inGate = (gate: Planned["gate"]) => planned.filter((each) => each.gate === gate);
  return [
    ...inGate("unjudged"),
    ...[...inGate("candidate").slice(0, MERGED_PER_RUN), ...inGate("outside")].slice(
      0,
      JUDGED_PER_RUN,
    ),
  ];
};

if (import.meta.main) {
  await runReport(async () => {
    console.log(`pulls=${JSON.stringify(await planOf(githubRepository()))}`);
  });
}
