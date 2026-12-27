import { expect, test } from "bun:test";

import { readSession, signInClient, updateSignedInUser } from "../sign-in-client";

const bypassSessionExpiry = (client: typeof signInClient) => {
  // @ts-expect-error session を読む getSession は、公開する client に無い
  void client.getSession;
  // @ts-expect-error session を購読する useSession は、公開する client に無い
  void client.useSession;
  // @ts-expect-error 任意の endpoint を呼ぶ $fetch は、公開する client に無い
  void client.$fetch;
  // @ts-expect-error 名前と写真を保存する updateUser は、公開する client に無い
  void client.updateUser;
};

test("session を読む時と名前を保存する時は、session 切れを受ける readSession と updateSignedInUser を通す (型の検査は typecheck が行う)", () => {
  expect([typeof bypassSessionExpiry, typeof readSession, typeof updateSignedInUser]).toEqual([
    "function",
    "function",
    "function",
  ]);
});
