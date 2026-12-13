import { Effect } from "effect";
import { FIXTURES } from "./fixtures";
import { brokenProbes, outcomesOfBaseClientAgainst } from "./truth";
import { buildVariant } from "./variants";
import { wireBreaks } from "./wire-compat";

const base = await buildVariant({ name: "base", edits: [] });
const before = await outcomesOfBaseClientAgainst(base.handler);
const disagreements: Array<string> = [];

console.log("## M5 正解と、契約の 2 つの版を runtime で当てる検査の判定");
for (const fixture of FIXTURES) {
  const variant = await buildVariant(fixture);
  const truth = brokenProbes(before, await outcomesOfBaseClientAgainst(variant.handler));
  const { breaks: found, compared } = await Effect.runPromise(wireBreaks(base.api, variant.api));
  const agrees = truth.length > 0 === found.length > 0;
  if (!agrees) disagreements.push(fixture.name);
  console.log(
    JSON.stringify({
      fixture: fixture.name,
      truth: truth.length > 0 ? "壊れる" : "壊れない",
      wireCompat: found.length > 0 ? "壊れる" : "壊れない",
      agrees,
      compared,
      truthDetail: truth,
      wireCompatDetail: found.map((line) => line.slice(0, 160)),
    }),
  );
}

if (disagreements.length > 0) {
  console.error(`正解と食い違う: ${disagreements.join(", ")}`);
  process.exit(1);
}
