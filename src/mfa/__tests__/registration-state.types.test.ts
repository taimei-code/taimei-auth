import { expect, test } from "bun:test";
import { Match } from "effect";
import type { Effect } from "effect";
import type { UnverifiedMfaRegistrationState } from "../policy";
import type { MfaTotpRepo } from "../totp/ports";

type Found = Effect.Success<ReturnType<MfaTotpRepo["Service"]["findMfaTotp"]>>;
type Enabled = Extract<Found, { readonly _tag: "Enabled" }>;
type Unverified = Extract<Found, { readonly _tag: "Unverified" }>;

declare const replay: (
  state: UnverifiedMfaRegistrationState<{ readonly verifiedAt: Date | null }>,
) => void;
declare const enabled: Enabled;
declare const unverified: Unverified;

const allHandled = (state: Found) =>
  Match.valueTags(state, { Unregistered: () => 0, Unverified: () => 1, Enabled: () => 2 });
const enabledUnhandled = (state: Found) =>
  // @ts-expect-error 3 状態のうち 1 つを扱わない分岐は書けない
  Match.valueTags(state, { Unregistered: () => 0, Unverified: () => 1 });

const replaysUnverified = () => replay(unverified);
// @ts-expect-error 「登録済み未有効」だけを受ける関数に「有効」の値は渡せない
const replaysEnabled = () => replay(enabled);

const readsRowByTag = (state: Found) =>
  state._tag === "Enabled" ? state.row.secretCiphertext : undefined;
// @ts-expect-error 登録状態を読む関数の戻り値の行の列は、値の種類を見ずに読めない
const readsRowUntagged = (state: Found) => state.row.secretCiphertext;

test("MFA 登録状態の 3 状態は、扱い忘れと取り違えと種類を見ない列の読みを書けない (型の検査は typecheck が行う)", () => {
  expect([allHandled, enabledUnhandled, replaysUnverified, replaysEnabled]).toBeArray();
  expect([readsRowByTag, readsRowUntagged]).toBeArray();
});
