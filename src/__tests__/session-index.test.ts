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

describe("利用者ごとの session の一覧を、同時に書いても項目が落ちないように合わせる", () => {
  test("better-auth が同じ一覧を読んで別々に足した 2 つの書き込みを合わせると、両方の session が残る", () => {
    const first = mergeSessionIndex(
      JSON.stringify([entry("s0", 60)]),
      JSON.stringify([entry("s0", 60), entry("s1", 120)]),
      NOW,
    );
    const second = mergeSessionIndex(
      first.value,
      JSON.stringify([entry("s0", 60), entry("s2", 90)]),
      NOW,
    );

    expect(tokensOf(second.value)).toEqual(["s0", "s2", "s1"]);
  });

  test("同じ token は書き込む側の期限にする", () => {
    const merged = mergeSessionIndex(
      JSON.stringify([entry("s0", 60)]),
      JSON.stringify([entry("s0", 300)]),
      NOW,
    );

    expect(decodeEntries(merged.value)).toEqual([entry("s0", 300)]);
  });

  test("保存済みにだけある項目は、期限内なら残し、期限が切れていれば残さない", () => {
    const merged = mergeSessionIndex(
      JSON.stringify([entry("expired", 0), entry("alive", 1)]),
      JSON.stringify([entry("s1", 60)]),
      NOW,
    );

    expect(tokensOf(merged.value)).toEqual(["alive", "s1"]);
  });

  test("読めない保存済みの値は、空の一覧として扱う", () => {
    const merged = mergeSessionIndex("not-json", JSON.stringify([entry("s1", 60)]), NOW);

    expect(tokensOf(merged.value)).toEqual(["s1"]);
  });

  test("一覧の有効期限は、合わせた後のいちばん遅い session の期限に合わせる", () => {
    const merged = mergeSessionIndex(
      JSON.stringify([entry("s0", 600)]),
      JSON.stringify([entry("s1", 60)]),
      NOW,
    );

    expect(merged.ttlSeconds).toBe(600);
  });

  test("前の版が保存した形の一覧に書き込みを合わせると、期限内の項目が残り、項目は token と expiresAt だけで保存する", () => {
    const stored = `[{"token":"kept","expiresAt":${NOW + 60_000},"note":"x"}]`;

    const merged = mergeSessionIndex(stored, JSON.stringify([entry("s1", 120)]), NOW);

    expect(merged.value).toBe(
      `[{"token":"kept","expiresAt":${NOW + 60_000}},{"token":"s1","expiresAt":${NOW + 120_000}}]`,
    );
  });

  test("保存された一覧のうち、期限が有限でない項目と形の違う項目は捨て、残りの項目は残す", () => {
    const stored = `[{"token":"infinite","expiresAt":1e999},{"token":"no-expiry"},"text",{"token":"kept","expiresAt":${NOW + 60_000}}]`;

    const merged = mergeSessionIndex(stored, "[]", NOW);

    expect(tokensOf(merged.value)).toEqual(["kept"]);
  });

  test("配列でない保存済みの値は、空の一覧として扱う", () => {
    const merged = mergeSessionIndex('{"token":"s0"}', JSON.stringify([entry("s1", 60)]), NOW);

    expect(tokensOf(merged.value)).toEqual(["s1"]);
  });
});
