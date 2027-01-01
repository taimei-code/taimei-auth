import { argv } from "node:process";
import { stripVTControlCharacters } from "node:util";
import { ciStep } from "./ci-script";
import { writeMaterial } from "./dependabot-material";
import { type FailedJob, repairOf } from "./dependabot-repair";
import { githubJobLog } from "./github";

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

export const COLLECT_REPAIR_MATERIAL = ciStep({
  receives: { GITHUB_TOKEN: "required", REPAIR: "required" },
  returns: [],
});

if (import.meta.main) {
  await COLLECT_REPAIR_MATERIAL.run(async ({ REPAIR }) => {
    const repair = repairOf(REPAIR);
    await writeMaterial(argv[2], repair, await logsOf(githubJobLog, repair.jobs));
    return {};
  });
}
