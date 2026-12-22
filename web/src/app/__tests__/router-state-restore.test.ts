import { describe, expect, test } from "bun:test";

import { ACCOUNT_ROUTER } from "../account/route";
import { AUTH_ROUTER } from "../auth/route";

describe("画面の状態と browser の履歴", () => {
  test.each([
    ["/account", ACCOUNT_ROUTER],
    ["/auth", AUTH_ROUTER],
  ])("%s は、入力中の確認コードと送信中の状態を history.state に残さず、戻った時に復元しない", (_name, router) => {
    expect(router.restore).toBe(false);
  });
});
