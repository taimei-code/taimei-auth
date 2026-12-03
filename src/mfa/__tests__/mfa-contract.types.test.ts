import { expect, test } from "bun:test";
import type { EndpointsBreakingSessionMiddleware } from "../../account/reauthentication-contract";
import type { MfaChangeBudget, MfaGroup } from "../mfa-contract";

const _everyEndpointHasSessionMiddleware: [
  EndpointsBreakingSessionMiddleware<typeof MfaGroup, MfaChangeBudget>,
] extends [never]
  ? true
  : false = true;

test("MFA の群は、どの endpoint もログインを求め、状態を変える endpoint だけが session ごとの試行枠を持つ (.middleware の後から足した endpoint と、試行枠を持つ GET の endpoint は型エラーになる。typecheck で検査する)", () => {
  expect(_everyEndpointHasSessionMiddleware).toBe(true);
});
