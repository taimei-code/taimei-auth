import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { CHECKS, PREPARATIONS } from "../../scripts/checks";
import {
  indexOfStepRunning,
  readWorkflow as readWorkflowAs,
  UnknownRecord,
} from "../../src/__tests__/config-invariant-helpers";

const PublishStep = Schema.Struct({
  run: Schema.optionalKey(Schema.String),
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

const SMOKE = "scripts/testing-image-smoke.sh";
const PACKED_SERVER_SMOKE = "bun run build:testing-server && bun testing/smoke/packed-server.ts";

describe("試験の環境の image と断片は、出す前に断片のとおりに起動して確かめる", () => {
  test("PR の CI は、まとめた server を写した image を作ってから、断片で起動してログインまで通す", () => {
    expect(CHECKS.testingImage.command).toStartWith(`bash ${SMOKE} `);
    expect(CHECKS.testingImage.needs).toEqual(["testingImage"]);
    expect(PREPARATIONS.testingImage.command).toContain("-f testing/Dockerfile");
    expect(PREPARATIONS.testingImage.needs).toContain("testingServer");
  });

  test("publish は、main の CI が成功した後か main からの手動の起動でだけ始まる (deploy と同じ条件)", () => {
    const publish = readWorkflow("publish-auth-client.yml");

    expect(Object.keys(publish.on).sort()).toEqual(["workflow_dispatch", "workflow_run"]);
    expect(publish.on.workflow_run).toEqual({
      workflows: ["CI"],
      types: ["completed"],
      branches: ["main"],
    });
    expect(publish.jobs.publish?.if).toBe(readWorkflow("deploy.yml").jobs.deploy?.if);
  });

  test("publish は、image の push と npm publish の前に断片で起動して確かめる", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];
    const smoke = indexOfStepRunning(steps, SMOKE);

    expect(smoke).toBeGreaterThanOrEqual(0);
    expect(smoke).toBeLessThan(indexOfStepRunning(steps, "docker push"));
    expect(smoke).toBeLessThan(indexOfStepRunning(steps, "npm publish"));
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

    expect(sdk).toBeGreaterThan(indexOfStepRunning(steps, SMOKE));
    expect(nonProduction).toBeGreaterThan(sdk);
    expect(nonProduction).toBeLessThan(indexOfStepRunning(steps, "git tag"));
    expect(steps[nonProduction]?.if).toBe(steps[sdk]?.if);
  });

  test("publish は、本番以外の package の断片の検査と build を SDK の npm publish の前に済ませる (SDK の後に失敗しうるのを registry への送信だけにする)", () => {
    const steps = readWorkflow("publish-auth-client.yml").jobs.publish?.steps ?? [];
    const prepare = steps.findIndex(
      (step) =>
        step["working-directory"] === "packages/auth-client-non-production" &&
        (step.run ?? "").includes("prepublishOnly"),
    );

    expect(prepare).toBeGreaterThan(indexOfStepRunning(steps, "generate-testing-fragment.sh"));
    expect(prepare).toBeLessThan(indexOfStepRunning(steps, "npm publish"));
  });
});
