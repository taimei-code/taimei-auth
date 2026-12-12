import { describe, expect, test } from "bun:test";
import { Record } from "effect";
import type { Role } from "../policy";
import { ROLE_LABELS_JA, roleLabelJa } from "../role-label";

describe("roleLabelJa", () => {
  for (const role of Record.keys(ROLE_LABELS_JA)) {
    test(`${role} → ${ROLE_LABELS_JA[role]}`, () => {
      expect(roleLabelJa(role)).toBe(ROLE_LABELS_JA[role]);
    });
  }

  test("bundle が知らない role は raw を返し空欄にしない", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bundle が知らない role の文字列が届いた時の fallback を試すため、型の外の値を Role として渡す
    expect(roleLabelJa("SUPERVISOR" as Role)).toBe("SUPERVISOR");
  });
});
