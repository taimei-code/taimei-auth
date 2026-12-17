import { expect, test } from "bun:test";
import { Effect } from "effect";
import { exitCodeOfCheck, FOUND_BREAKING } from "../check-cli";

const exitCodeInsteadOfBreaks = () =>
  exitCodeOfCheck({
    subject: "対象",
    usage: "usage: <ref>",
    ref: "origin/main",
    // @ts-expect-error 比べる処理は壊れの説明の一覧を返す。exit code の number は返せない
    breaksAgainst: () => Effect.succeed(FOUND_BREAKING),
    describeFailure: String,
  });

test("比べる処理は exit code を返せず、壊れの一覧だけを返す (型の検査は typecheck が行う)", () => {
  expect([exitCodeInsteadOfBreaks]).toBeArray();
});
