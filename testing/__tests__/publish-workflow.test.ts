import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { CHECKS } from "../../scripts/checks";
import {
  indexOfStepRunning,
  readWorkflow as readWorkflowAs,
  UnknownRecord,
} from "../../src/__tests__/config-invariant-helpers";
import { workflowFile } from "../../src/__tests__/workflow-file";

const PublishStep = Schema.Struct({
  run: Schema.optionalKey(Schema.String),
  uses: Schema.optionalKey(Schema.String),
  if: Schema.optionalKey(Schema.String),
  "working-directory": Schema.optionalKey(Schema.String),
});

const Workflow = Schema.Struct({
  on: UnknownRecord,
  jobs: Schema.Record(
    Schema.String,
    Schema.Struct({
      if: Schema.optionalKey(Schema.String),
      steps: Schema.Array(PublishStep),
    }),
  ),
});

const readWorkflow = (name: string) => readWorkflowAs(name, Workflow);

const PACKED_SERVER_SMOKE = "bun run build:testing-server && bun testing/smoke/packed-server.ts";

describe("試験用の server は、出す前に pack した package から起動して確かめる", () => {
  test("publish は、deploy と同じ条件でだけ始まる (main の先頭の CI の成功か、main からの手動の起動)", () => {
    const publish = readWorkflow("publish-auth-client.yml");

    expect(Object.keys(publish.on).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect(publish.on.workflow_run).toEqual({
      workflows: ["CI"],
      types: ["completed"],
      branches: ["main"],
    });
    expect(publish.jobs.publish?.if).toBe(readWorkflow("deploy.yml").jobs.deploy?.if);
  });

  test("deploy と publish の順番待ちは job に付ける (workflow に付けると、条件に外れて skip される run が、待っている新しい run を取り消す)", () => {
    const workflows = ["deploy.yml", "publish-auth-client.yml"].map(workflowFile);

    expect(workflows.map(({ concurrency }) => concurrency)).toEqual([undefined, undefined]);
    expect(
      workflows.flatMap(({ jobs }) => Object.values(jobs).map(({ concurrency }) => concurrency)),
    ).toEqual(
      ["deploy-staging", "deploy-production", "publish-auth-client"].map((group) => ({
        group,
        "cancel-in-progress": false,
      })),
    );
  });

  test("publish は、Docker の image を作らず、送りもしない (consumer に配る起動の方法は package の command の 1 つ)", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];

    expect(steps.filter(({ run = "", uses = "" }) => /\bdocker\b/.test(`${run} ${uses}`))).toEqual(
      [],
    );
  });

  test("PR の CI と publish は、試験用の server をまとめ、pack した package だけで起動して確かめる。publish は、同じ commit からまとめ、package を出す準備と npm publish の前に済ませる", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];
    const smoke = indexOfStepRunning(steps, PACKED_SERVER_SMOKE);

    expect(PACKED_SERVER_SMOKE).toEndWith(CHECKS.packedServer.command);
    expect(CHECKS.packedServer.needs).toContain("testingServer");
    expect(smoke).toBeGreaterThan(indexOfStepRunning(steps, "bun run build:packages"));
    expect(smoke).toBeLessThan(indexOfStepRunning(steps, "prepublishOnly"));
    expect(smoke).toBeLessThan(indexOfStepRunning(steps, "npm publish"));
  });

  test("publish は、smoke と SDK の npm publish の後、release の tag の前に、本番以外の package を npm publish する (2 つを同じ版で同時に出す)", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];
    const publishIn = (dir: string) =>
      steps.findIndex(
        (step) => step["working-directory"] === dir && (step.run ?? "").includes("npm publish"),
      );
    const sdk = publishIn("packages/auth-client");
    const nonProduction = publishIn("packages/auth-client-non-production");

    expect(sdk).toBeGreaterThan(indexOfStepRunning(steps, PACKED_SERVER_SMOKE));
    expect(nonProduction).toBeGreaterThan(sdk);
    expect(nonProduction).toBeLessThan(indexOfStepRunning(steps, "git tag"));
    expect(steps[nonProduction]?.if).toBe(steps[sdk]?.if);
  });

  test("publish は、本番以外の package の中身の検査と build を SDK の npm publish の前に済ませる (SDK の後に失敗しうるのを registry への送信だけにする)", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];
    const prepare = steps.findIndex(
      (step) =>
        step["working-directory"] === "packages/auth-client-non-production" &&
        (step.run ?? "").includes("prepublishOnly"),
    );

    expect(prepare).toBeGreaterThan(indexOfStepRunning(steps, PACKED_SERVER_SMOKE));
    expect(prepare).toBeLessThan(indexOfStepRunning(steps, "npm publish"));
  });
});
