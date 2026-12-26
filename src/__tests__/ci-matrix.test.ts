import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { CHECKS } from "../../scripts/checks";
import { readRepoFile } from "./source-scan";
import { workflowFile } from "./workflow-file";

const MOST_JOBS_WITHOUT_WAITING_WHEN_TWO_RUNS_OVERLAP = 10;
const NAMES_REQUIRED_BEFORE_THE_MATRIX = ["e2e", "docker"];

const Matrix = Schema.Struct({
  matrix: Schema.Struct({ check: Schema.Array(Schema.String) }),
});

const ci = workflowFile("ci.yml");
const { check: names } = Schema.decodeUnknownSync(Matrix)(ci.jobs.check?.["strategy"]).matrix;
const entries = names.map((name) => {
  const [, job = "", shard] = /^(\w+)(?: --shard=(\d+\/\d+))?$/.exec(name) ?? [];
  return { name, job, shard };
});
const jobsOfTable = [...new Set(Object.values(CHECKS).map(({ job }) => job))];

describe("CI は、検査の表の job を matrix で全部流す", () => {
  test("matrix の名前は job か job --shard=番号/総数 で、job は表の job と同じ集合である (ほかの引数を付けると、試験の一部しか流れない)", () => {
    expect(entries.filter(({ job }) => job === "")).toEqual([]);
    expect(new Set(entries.map(({ job }) => job))).toEqual(new Set(jobsOfTable));
  });

  test.each(
    jobsOfTable,
  )("job %s は、shard に分けないなら 1 つ、分けるなら 1 から最後までそろう (抜けると、その分の試験が流れない)", (job) => {
    const shards = entries.filter((entry) => entry.job === job).map(({ shard }) => shard);
    expect<unknown[]>(shards).toEqual(
      shards.length === 1 ? [undefined] : shards.map((_, index) => `${index + 1}/${shards.length}`),
    );
  });

  test("1 つの run の job は 10 個までである (同時に走らせられるのは 20 個で、超えると、重なった run が runner を待つ)", () => {
    expect(names.length + NAMES_REQUIRED_BEFORE_THE_MATRIX.length).toBeLessThanOrEqual(
      MOST_JOBS_WITHOUT_WAITING_WHEN_TWO_RUNS_OVERLAP,
    );
  });

  test("job は 2 種類だけで、matrix の job は表の行のほかに何も流さず、必須の検査の旧い名前の job は matrix の 1 つでも成功でなければ落ちる (always() が無いと skip に、continue-on-error があると成功になり、必須の検査を通った扱いになる)", () => {
    const runner = { "runs-on": "ubuntu-24.04-arm", "timeout-minutes": 5 };
    expect<unknown>(ci.jobs).toEqual({
      check: {
        ...runner,
        name: `\${{ matrix.check }}`,
        strategy: { "fail-fast": false, matrix: { check: names } },
        steps: [
          {
            uses: expect.stringMatching(/^actions\/checkout@/),
            with: { "fetch-depth": 2, "persist-credentials": false },
          },
          {
            uses: expect.stringMatching(/^oven-sh\/setup-bun@/),
            with: { "bun-version": expect.any(String), "no-cache": true },
          },
          { run: `bun scripts/check.ts \${{ matrix.check }}` },
        ],
      },
      required: {
        ...runner,
        name: `\${{ matrix.name }}`,
        strategy: { "fail-fast": false, matrix: { name: NAMES_REQUIRED_BEFORE_THE_MATRIX } },
        needs: "check",
        if: "always()",
        steps: [{ run: `test "\${{ needs.check.result }}" = success` }],
      },
    });
  });

  test("checkout の通信が止まったら 5 秒で切る (切らないと、job の期限まで何も起きない)", () => {
    expect(ci.env).toMatchObject({
      GIT_HTTP_LOW_SPEED_LIMIT: "1000",
      GIT_HTTP_LOW_SPEED_TIME: "5",
    });
  });

  test("秘密の値と書き込みの権限を渡さない", () => {
    expect(ci.permissions).toEqual({ contents: "read" });
    expect(readRepoFile(".github/workflows/ci.yml")).not.toMatch(/\bsecrets\b/);
  });
});
