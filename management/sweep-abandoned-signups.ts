import { sweepAbandonedSignups } from "../src/account/sweep-abandoned-signups";
import { bootInMemory } from "../src/boot";

const DEFAULT_TTL_HOURS = 24;

export const ttlHoursOf = (given: string | undefined): number => {
  const hours = given === undefined ? DEFAULT_TTL_HOURS : Number(given);
  if (!(hours > 0 && Number.isFinite(hours))) {
    throw new Error(`SWEEP_TTL_HOURS は 0 より大きい数にする: ${JSON.stringify(given)}`);
  }
  return hours;
};

if (import.meta.main) {
  const ttlHours = ttlHoursOf(process.env.SWEEP_TTL_HOURS);
  const execute = process.argv.includes("--execute");
  const report = await bootInMemory().runPromise(
    sweepAbandonedSignups({ olderThanMs: ttlHours * 60 * 60 * 1000, execute }),
  );
  console.log(
    JSON.stringify({ mode: execute ? "execute" : "dry-run", ttlHours, ...report }, null, 2),
  );
  process.exit(0);
}
