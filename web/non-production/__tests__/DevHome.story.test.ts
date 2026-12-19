import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";
import { Story } from "effect/ui/testing";

import { runScoped } from "../../src/shared/__tests__/effect-ui-runners";
import { DevHome, DevHomeMessage } from "../DevHome";

const props = Option.some({
  _tag: "DevHome",
  devAccounts: [],
  browserAccounts: [],
  viewer: { _tag: "SignedOut", notice: "None" },
  destination: { _tag: "AccountPage" },
  signInAction: "/dev-home/sign-in",
  signOutAction: "/dev-home/sign-out",
  featureFlagsHref: null,
} as const);

describe("開発者ホームの絞り込み", () => {
  test("開いた直後は絞り込みの文字が空で、通信しない", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(DevHome, props);
        expect(s.model.query).toBe("");
        expect(s.pending).toEqual([]);
      }),
    );
  });

  test("絞り込み欄に入れた文字を、最後の入力のとおりに持つ", async () => {
    await runScoped(
      Effect.gen(function* () {
        const s = yield* Story.make(DevHome, props);
        s.send(DevHomeMessage.UpdatedQuery({ query: "dev" })).send(
          DevHomeMessage.UpdatedQuery({ query: " dev-owner " }),
        );
        expect(s.model.query).toBe(" dev-owner ");
      }),
    );
  });
});
