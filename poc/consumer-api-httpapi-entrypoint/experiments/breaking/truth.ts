import type { Outcome, ProbeName } from "../../src/probe";
import { runProbe } from "../../src/probe";

export const TRUTH_PROBES: ReadonlyArray<ProbeName> = [
  "signed-in",
  "no-cookie",
  "other-cookie",
  "membership-active",
  "membership-deleted",
  "membership-not-found",
];

const inProcess = (handler: (request: Request) => Promise<Response>): typeof fetch =>
  Object.assign(
    (input: RequestInfo | URL, init?: RequestInit) => handler(new Request(input, init)),
    {
      preconnect: fetch.preconnect,
    },
  );

export const outcomesOfBaseClientAgainst = async (
  handler: (request: Request) => Promise<Response>,
): Promise<ReadonlyMap<ProbeName, Outcome>> => {
  const outcomes = new Map<ProbeName, Outcome>();
  for (const name of TRUTH_PROBES) {
    outcomes.set(
      name,
      await runProbe(name, {
        fetch: inProcess(handler),
        baseUrl: "http://in-process",
        redirect: "manual",
      }),
    );
  }
  return outcomes;
};

export const brokenProbes = (
  before: ReadonlyMap<ProbeName, Outcome>,
  after: ReadonlyMap<ProbeName, Outcome>,
): ReadonlyArray<string> =>
  TRUTH_PROBES.filter(
    (name) =>
      before.get(name)?.outcome !== "undeclared" && after.get(name)?.outcome === "undeclared",
  ).map((name) => {
    const outcome = after.get(name);
    return outcome?.outcome === "undeclared"
      ? `${name}→${outcome.reason ?? outcome.tag}${outcome.status ? ` ${outcome.status}` : ""}`
      : name;
  });
