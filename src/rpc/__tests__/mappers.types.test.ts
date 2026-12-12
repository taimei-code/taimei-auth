import { expect, test } from "bun:test";
import type { UserRow } from "@/db/repositories/user";
import { toProtoUser } from "../mappers";

declare const row: UserRow;

// @ts-expect-error 現在の事業所の組を渡さない書き方は書けない
const _withoutCurrent = (): Parameters<typeof toProtoUser> => [row];

// @ts-expect-error 変換が受ける user 行は、現在の事業所の生の列を持たない
type _ReadsRawColumn = Parameters<typeof toProtoUser>[0]["lastUsedCompanyId"];

test("user 行の型は現在の事業所の生の列を持たない (型の検査は typecheck が行う)", () => {
  expect(typeof toProtoUser).toBe("function");
});
