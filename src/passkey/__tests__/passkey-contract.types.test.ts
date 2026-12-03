import { expect, test } from "bun:test";
import type { EndpointsBreakingSessionMiddleware } from "../../account/reauthentication-contract";
import type {
  PasskeyChangeBudget,
  PasskeyGroup,
  PasskeySignInEndpointsLackingIpBudget,
} from "../passkey-contract";

const _everyEndpointHasSessionMiddleware: [
  EndpointsBreakingSessionMiddleware<typeof PasskeyGroup, PasskeyChangeBudget>,
] extends [never]
  ? true
  : false = true;

test("パスキーの群は、どの endpoint もログインを求め、GET 以外の endpoint だけが session ごとの試行枠を持つ (.middleware の後から足した endpoint と、試行枠を持つ GET の endpoint は型エラーになる。typecheck で検査する)", () => {
  expect(_everyEndpointHasSessionMiddleware).toBe(true);
});

const _everySignInEndpointHasIpBudget: [PasskeySignInEndpointsLackingIpBudget] extends [never]
  ? true
  : false = true;

test("パスキーのログインの群に .middleware の後から足した endpoint は、IP ごとの試行枠を持たず型エラーになる (typecheck で検査する)", () => {
  expect(_everySignInEndpointHasIpBudget).toBe(true);
});
