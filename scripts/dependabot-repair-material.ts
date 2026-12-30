import { argv } from "node:process";
import { stripVTControlCharacters } from "node:util";
import { runReport } from "./ci-script";
import { writeMaterial } from "./dependabot-material";
import { type FailedJob, repairOf } from "./dependabot-repair";
import { githubJobLog, requiredEnv } from "./github";

const CONTROL_CHARACTER = /(?![\n\t])\p{Cc}/gu;

export const logsOf = async (
  readLog: (job: number) => Promise<string>,
  jobs: ReadonlyArray<FailedJob>,
): Promise<ReadonlyMap<string, string>> =>
  new Map(
    await Promise.all(
      jobs.map(
        async ({ id, name }) =>
          [
            `logs/${name.replaceAll("/", "+")}.txt`,
            stripVTControlCharacters(await readLog(id)).replaceAll(CONTROL_CHARACTER, ""),
          ] as const,
      ),
    ),
  );

if (import.meta.main) {
  await runReport(async () => {
    const repair = repairOf(requiredEnv("REPAIR"));
    await writeMaterial(argv[2], repair, await logsOf(githubJobLog, repair.jobs));
  });
}
