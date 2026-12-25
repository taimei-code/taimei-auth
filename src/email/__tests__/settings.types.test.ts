import { expect, test } from "bun:test";
import { ACCOUNT_PAGE_PATHS } from "../../account-paths";
import { accountPageUrl } from "../settings";

// @ts-expect-error アカウント管理画面の route に無い path は、メールの行き先にできない
accountPageUrl("/dashboard");

test("メールの行き先は、アカウント管理画面の route と同じ定数の path だけを受ける (typecheck で検査する)", () => {
  expect(ACCOUNT_PAGE_PATHS.map(accountPageUrl)).toHaveLength(ACCOUNT_PAGE_PATHS.length);
});
