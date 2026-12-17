import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import {
  CANNOT_JUDGE,
  exitCodeOfCheck,
  FOUND_BREAKING,
  NO_BREAKING,
  scratchDirectory,
} from "../check-cli";
import { REPO_ROOT } from "../base-ref";

const stderr = spyOn(console, "error").mockImplementation(() => {});
const stdout = spyOn(console, "log").mockImplementation(() => {});

afterEach(() => {
  stderr.mockClear();
  stdout.mockClear();
});

afterAll(() => {
  stderr.mockRestore();
  stdout.mockRestore();
});

const exitCodeOf = (
  ref: string | undefined,
  breaksAgainst: (ref: string) => Effect.Effect<ReadonlyArray<string>, string>,
  subject = "対象",
) =>
  Effect.runPromise(
    exitCodeOfCheck({
      subject,
      usage: "usage: <ref>",
      ref,
      breaksAgainst,
      describeFailure: (failure) => `失敗: ${failure}`,
    }),
  );

describe("検査の CLI は、壊れなしを 0、壊れありを 100、判定できないを 2 の exit code にする", () => {
  test("壊れの一覧が空だと、破壊的変更なしを stdout に出して壊れなし (0)", async () => {
    expect(await exitCodeOf("origin/main", () => Effect.succeed([]))).toBe(NO_BREAKING);
    expect(stdout.mock.calls).toEqual([["対象: 破壊的変更なし"]]);
    expect(stderr).not.toHaveBeenCalled();
  });

  test("壊れの一覧があると、説明を 1 行ずつ stderr に出して壊れあり (100)", async () => {
    expect(await exitCodeOf("origin/main", () => Effect.succeed(["a が無い", "b が無い"]))).toBe(
      FOUND_BREAKING,
    );
    expect(stderr.mock.calls).toEqual([["a が無い"], ["b が無い"]]);
    expect(stdout).not.toHaveBeenCalled();
  });

  test("base の ref が無いと、使い方を出して判定できない (2)", async () => {
    expect(await exitCodeOf(undefined, () => Effect.succeed([]))).toBe(CANNOT_JUDGE);
    expect(stderr).toHaveBeenCalledWith("対象の検査は判定できない: usage: <ref>");
  });

  test("対象の名前が ASCII の文字で終わると、検査の名前との間に空白を 1 つ入れる", async () => {
    expect(await exitCodeOf(undefined, () => Effect.succeed([]), "SDK の export")).toBe(
      CANNOT_JUDGE,
    );
    expect(stderr).toHaveBeenCalledWith("SDK の export の検査は判定できない: usage: <ref>");
  });

  test("比べる処理が型付きの失敗を返すと、その説明を出して判定できない (2)", async () => {
    expect(await exitCodeOf("origin/main", () => Effect.fail("base が無い"))).toBe(CANNOT_JUDGE);
    expect(stderr).toHaveBeenCalledWith("対象の検査は判定できない: 失敗: base が無い");
  });

  test("比べる処理が想定外の例外で落ちても、原因を出して判定できない (2)", async () => {
    expect(await exitCodeOf("origin/main", () => Effect.die(new Error("想定外")))).toBe(
      CANNOT_JUDGE,
    );
    expect(String(stderr.mock.calls[0]?.[0])).toContain("想定外");
  });
});

describe("一時 dir は、scope を閉じると消える", () => {
  test("parent が無くても作り、使い終わると消す", async () => {
    const parent = join(mkdtempSync(join(tmpdir(), "check-cli-")), "nested/cache");
    const created = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const dir = yield* scratchDirectory(parent, "scratch-");
          expect(existsSync(dir)).toBe(true);
          return dir;
        }),
      ),
    );

    expect(existsSync(created)).toBe(false);
    rmSync(join(parent, "../.."), { recursive: true, force: true });
  });
});

describe("scripts/check-sdk-breaking.sh は、検査の CLI と同じ exit code で壊れありを読む", () => {
  test("script の FOUND_BREAKING は、CLI が壊れありで返す値と同じである", () => {
    expect(
      readFileSync(join(REPO_ROOT, "scripts/check-sdk-breaking.sh"), "utf8").match(
        /^FOUND_BREAKING=(\d+)$/m,
      )?.[1],
    ).toBe(String(FOUND_BREAKING));
  });
});
