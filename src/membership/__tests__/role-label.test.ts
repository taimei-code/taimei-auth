import { expect, test } from "bun:test";
import type { Role } from "../policy";
import { roleLabelJa } from "../role-label";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bundle が知らない role の文字列が届いた時の fallback を試すため、型の外の値を Role として渡す
const unknownRole = "SUPERVISOR" as Role;

test.each([
  ["OWNER", "オーナー"],
  ["ADMIN", "管理者"],
  ["MEMBER", "メンバー"],
  [unknownRole, "SUPERVISOR"],
] as const)("role の %s は画面で %s と表示する (知らない role は空欄にしない)", (role, label) => {
  expect(roleLabelJa(role)).toBe(label);
});
