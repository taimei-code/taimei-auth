import { Schema } from "effect";
import {
  decodeYaml,
  readWorkflow,
  UnknownRecord,
  workflowFileNames,
} from "./config-invariant-helpers";
import { readRepoFile } from "./source-scan";

const Step = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  run: Schema.optionalKey(Schema.String),
  uses: Schema.optionalKey(Schema.String),
  if: Schema.optionalKey(Schema.String),
  with: Schema.optionalKey(UnknownRecord),
  env: Schema.optionalKey(UnknownRecord),
  shell: Schema.optionalKey(Schema.String),
  "continue-on-error": Schema.optionalKey(Schema.Unknown),
  "working-directory": Schema.optionalKey(Schema.String),
});
const Job = Schema.StructWithRest(
  Schema.Struct({
    if: Schema.optionalKey(Schema.String),
    environment: Schema.optionalKey(Schema.String),
    needs: Schema.optionalKey(Schema.Unknown),
    concurrency: Schema.optionalKey(UnknownRecord),
    env: Schema.optionalKey(UnknownRecord),
    permissions: Schema.optionalKey(UnknownRecord),
    steps: Schema.optionalKey(Schema.Array(Step)),
  }),
  [UnknownRecord],
);
const WorkflowFile = Schema.StructWithRest(
  Schema.Struct({
    on: Schema.optionalKey(UnknownRecord),
    env: Schema.optionalKey(UnknownRecord),
    permissions: Schema.optionalKey(UnknownRecord),
    concurrency: Schema.optionalKey(UnknownRecord),
    jobs: Schema.Record(Schema.String, Job),
  }),
  [UnknownRecord],
);
export type WorkflowFile = typeof WorkflowFile.Type;

export const workflowFile = (name: string): WorkflowFile => readWorkflow(name, WorkflowFile);

export type NamedWorkflow = readonly [string, WorkflowFile];

export const workflows = (): NamedWorkflow[] =>
  workflowFileNames().map((name) => [name, workflowFile(name)]);

export const jobsIn = (entries: readonly NamedWorkflow[]) =>
  entries.flatMap(([name, workflow]) =>
    Object.entries(workflow.jobs).map(([jobName, job]) => ({
      at: `${name}#${jobName}`,
      workflow,
      job,
    })),
  );

export const stepsOf = (workflow: WorkflowFile, job?: string) =>
  Object.entries(workflow.jobs)
    .filter(([name]) => job === undefined || name === job)
    .flatMap(([, { steps = [] }]) => steps);

export type WorkflowStep = typeof Step.Type;

const CompositeAction = Schema.Struct({
  inputs: Schema.Record(Schema.String, UnknownRecord),
  runs: Schema.Struct({ steps: Schema.Array(Step) }),
});

export const compositeAction = (name: string) =>
  decodeYaml(CompositeAction, readRepoFile(`.github/actions/${name}/action.yml`));
