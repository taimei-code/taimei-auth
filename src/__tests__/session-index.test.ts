import { describe, expect, test } from "bun:test";
import { Schema } from "effect";
import { mergeSessionIndex, SessionIndexJson } from "../session-index";

const NOW = 1_000_000;
const entry = (token: string, expiresInSeconds: number) => ({
  token,
  expiresAt: NOW + expiresInSeconds * 1000,
});
const decodeEntries = Schema.decodeUnknownSync(SessionIndexJson);
const tokensOf = (value: string) => decodeEntries(value).map(({ token }) => token);
const listOf = (...entries: ReturnType<typeof entry>[]) => JSON.stringify(entries);

describe("利用者ごとの session の一覧を、同時に書いても項目が落ちないように合わせる", () => {
  test("better-auth が同じ一覧を読んで別々に足した 2 つの書き込みを合わせると、両方の session が残る", () => {
    const first = mergeSessionIndex(
      listOf(entry("s0", 60)),
      listOf(entry("s0", 60), entry("s1", 120)),
      NOW,
    );
    const second = mergeSessionIndex(first.value, listOf(entry("s0", 60), entry("s2", 90)), NOW);

    expect(tokensOf(second.value)).toEqual(["s0", "s2", "s1"]);
  });

  test.each([
    ["書き込む側が遅い", 60, 300],
    ["保存済みの側が遅い (期限を延ばした後に、延ばす前の一覧が届いた)", 300, 60],
  ])("同じ token が両方にあれば、期限の遅いほうを残す: %s", (_, stored, incoming) => {
    const merged = mergeSessionIndex(
      listOf(entry("s0", stored)),
      listOf(entry("s0", incoming)),
      NOW,
    );

    expect(decodeEntries(merged.value)).toEqual([entry("s0", 300)]);
  });

  test("一覧の有効期限は、合わせた後のいちばん遅い session の期限に合わせる", () => {
    const merged = mergeSessionIndex(listOf(entry("s0", 600)), listOf(entry("s1", 60)), NOW);

    expect(merged.ttlSeconds).toBe(600);
  });

  test.each([
    [
      "期限内の項目は残し、期限の切れた項目は残さない",
      listOf(entry("expired", 0), entry("alive", 1)),
      ["alive", "s1"],
    ],
    ["JSON として読めない値は空の一覧", "not-json", ["s1"]],
    ["配列でない値は空の一覧", '{"token":"s0"}', ["s1"]],
    [
      "期限が有限でない項目と形の違う項目は捨てて、残りは残す",
      `[{"token":"infinite","expiresAt":1e999},{"token":"no-expiry"},"text",{"token":"kept","expiresAt":${NOW + 60_000}}]`,
      ["kept", "s1"],
    ],
  ])("保存済みの一覧との合わせ込みは、%s", (_, stored, tokens) => {
    const merged = mergeSessionIndex(stored, listOf(entry("s1", 60)), NOW);

    expect(tokensOf(merged.value)).toEqual(tokens);
  });

  test("前の版が保存した形の一覧に書き込みを合わせると、期限内の項目が残り、項目は token と expiresAt だけで保存する", () => {
    const stored = `[{"token":"kept","expiresAt":${NOW + 60_000},"note":"x"}]`;

    const merged = mergeSessionIndex(stored, listOf(entry("s1", 120)), NOW);

    expect(merged.value).toBe(
      `[{"token":"kept","expiresAt":${NOW + 60_000}},{"token":"s1","expiresAt":${NOW + 120_000}}]`,
    );
  });
});
