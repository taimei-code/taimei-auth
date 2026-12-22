import { expect, test } from "bun:test";
import { Effect, Exit } from "effect";

import { listLinkedAccounts, listSessions } from "../auth-client-read";
import { BETTER_AUTH_FAILURE, whileBetterAuthAnswers } from "./better-auth-answers";

const READS: Array<{ name: string; run: () => Promise<Exit.Exit<unknown, unknown>> }> = [
  { name: "セッション", run: () => Effect.runPromiseExit(listSessions) },
  { name: "連携アカウント", run: () => Effect.runPromiseExit(listLinkedAccounts) },
];

test.each(
  READS,
)("better-auth が失敗の応答を返すと、$name の一覧の読み出しは空の一覧で成功せず失敗する", async ({
  run,
}) => {
  expect(Exit.isFailure(await whileBetterAuthAnswers(BETTER_AUTH_FAILURE, run))).toBe(true);
});

test.each(READS)("better-auth が一覧を返すと、$name の一覧の読み出しはその一覧で成功する", async ({
  run,
}) => {
  expect(await whileBetterAuthAnswers({ status: 200, body: [] }, run)).toEqual(Exit.succeed([]));
});
