import { parseStage, type ServedAt, type StageConfig, type StageName, STAGES } from "./stages";

const SMOKE_BY_SERVED_AT = {
  customDomain: "public",
  workersDevBehindAccess: "access",
} as const satisfies Record<ServedAt["kind"], string>;

export const stageFacts = (stageName: StageName) => {
  const stage: StageConfig = STAGES[stageName];
  return {
    worker_name: stage.workerName,
    base_url: stage.vars.AUTH_SERVICE_URL,
    smoke: SMOKE_BY_SERVED_AT[stage.servedAt.kind],
  };
};

if (import.meta.main) {
  for (const [key, value] of Object.entries(stageFacts(parseStage(process.argv[2] ?? "")))) {
    console.log(`${key}=${value}`);
  }
}
