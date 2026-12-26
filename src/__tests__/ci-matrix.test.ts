import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { CHECKS } from "../../scripts/checks";
import { workflowFile } from "./workflow-file";

const MOST_JOBS_WITHOUT_WAITING_WHEN_TWO_RUNS_OVERLAP = 10;

const Matrix = Schema.Struct({
  "fail-fast": Schema.Boolean,
  matrix: Schema.Struct({ check: Schema.Array(Schema.String) }),
});

const ci = workflowFile("ci.yml");
const { matrix, "fail-fast": failFast } = Schema.decodeUnknownSync(Matrix)(
  ci.jobs.check?.["strategy"],
);

const shardsOf = (job: string) =>
  matrix.check.flatMap((name) => {
    const [, shard] = name.split(" --shard=");
    return name.split(" ")[0] === job && shard !== undefined ? [shard] : [];
  });

describe("CI は、検査の表の job を matrix で全部流す", () => {
  test("matrix の job は、表の job と同じ集合である (表に job を足して matrix に書き忘れると、その検査は流れない)", () => {
    expect(new Set(matrix.check.map((name) => name.split(" ")[0]))).toEqual(
      new Set(Object.values(CHECKS).map(({ job }) => job)),
    );
    expect(failFast).toBe(false);
  });

  test.each([
    ...new Set(Object.values(CHECKS).map(({ job }) => job)),
  ])("job %s の shard は、1 から最後までそろう (抜けると、その分の試験が流れない)", (job) => {
    const shards = shardsOf(job);
    expect(shards).toEqual(shards.map((_, index) => `${index + 1}/${shards.length}`));
  });

  test("1 つの run の job は 10 個までである (同時に走らせられるのは 20 個で、超えると、重なった run が runner を待つ)", () => {
    expect(matrix.check.length).toBeLessThanOrEqual(
      MOST_JOBS_WITHOUT_WAITING_WHEN_TWO_RUNS_OVERLAP,
    );
  });

  test("必須の検査の旧い名前の job は、matrix の 1 つでも成功でなければ落ちる (always() が無いと skip になり、必須の検査を通った扱いになる)", () => {
    expect(ci.jobs.required).toMatchObject({
      strategy: { matrix: { name: ["e2e", "docker"] } },
      needs: "check",
      if: "always()",
      steps: [{ run: `test "\${{ needs.check.result }}" = success` }],
    });
  });

  test("PR の run だけが前の run を打ち切り、main の run は commit ごとに並んで流れる", () => {
    expect(ci.concurrency).toEqual({
      group: `ci-\${{ github.event_name == 'pull_request' && github.ref || github.sha }}`,
      "cancel-in-progress": `\${{ github.event_name == 'pull_request' }}`,
    });
  });

  test("job に渡す権限は contents: read だけである", () => {
    expect(ci.permissions).toEqual({ contents: "read" });
    expect(Object.values(ci.jobs).flatMap(({ permissions }) => permissions ?? [])).toEqual([]);
  });
});
