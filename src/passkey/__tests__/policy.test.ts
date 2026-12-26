import { expect, test } from "bun:test";
import { isPasskeyLimitReached } from "../policy";

test("パスキーの数の上限は 10 本で達し、同時の登録で何本超えても達したままになる", () => {
  expect([9, 10, 11, 19].map(isPasskeyLimitReached)).toEqual([false, true, true, true]);
});
