import { describe, expect, test } from "bun:test";
import { Effect, Option } from "effect";

import { answeringSpaHttpClient } from "../../shared/__tests__/replying-spa-http-client";
import {
  CompanyMemberships,
  isCurrentCompany,
  maybeCurrentMembership,
  membershipsOf,
  pageMembershipKeyOf,
  readCompanyState,
} from "../current-company";
import { COMPANY_A, COMPANY_B, currentOf, NO_COMPANY, unselectedOf } from "./company-memberships";
import { wireMembershipOf } from "../../shared/__tests__/company-memberships-answer";

const readWith = (body: unknown) =>
  Effect.runPromise(
    readCompanyState.pipe(
      Effect.provide(
        answeringSpaHttpClient(() =>
          Response.json(body, { headers: { "content-type": "application/json" } }),
        ),
      ),
    ),
  );

describe("所属の一覧の読み込み", () => {
  test("現在の事業所の id が所属の中に在ると、その所属を現在の事業所にする", async () => {
    expect(
      await readWith({
        current_company_id: COMPANY_B.companyId,
        memberships: [wireMembershipOf(COMPANY_A), wireMembershipOf(COMPANY_B)],
      }),
    ).toEqual(currentOf(COMPANY_B, [COMPANY_A, COMPANY_B]));
  });

  test.each([
    { name: "null", currentCompanyId: null },
    { name: "所属に無い id", currentCompanyId: "company-x" },
  ])("所属が在り、現在の事業所の id が $name なら、未選択にする", async ({ currentCompanyId }) => {
    expect(
      await readWith({
        current_company_id: currentCompanyId,
        memberships: [wireMembershipOf(COMPANY_A)],
      }),
    ).toEqual(unselectedOf([COMPANY_A]));
  });

  test("所属が無く、現在の事業所の id も null なら、事業所が無い", async () => {
    expect(await readWith({ current_company_id: null, memberships: [] })).toEqual(NO_COMPANY);
  });

  test("所属が無いのに現在の事業所の id が在ると、取得できなかったことにする", async () => {
    expect(await readWith({ current_company_id: "company-x", memberships: [] })).toEqual(
      CompanyMemberships.Unavailable({ failure: "Unexpected" }),
    );
  });
});

describe("所属の状態の読み方", () => {
  const unavailable = CompanyMemberships.Unavailable({ failure: "Unexpected" });

  test("現在の事業所は、現在の事業所が決まっている時だけ在る", () => {
    expect(maybeCurrentMembership(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]))).toEqual(
      Option.some(COMPANY_A),
    );
    for (const state of [unselectedOf([COMPANY_A]), NO_COMPANY, unavailable]) {
      expect(maybeCurrentMembership(state)._tag).toBe("None");
    }
  });

  test("今の事業所かどうかは、現在の事業所の id で決める", () => {
    const state = currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]);
    expect(isCurrentCompany(state, COMPANY_A.companyId)).toBe(true);
    expect(isCurrentCompany(state, COMPANY_B.companyId)).toBe(false);
    expect(isCurrentCompany(unselectedOf([COMPANY_A]), COMPANY_A.companyId)).toBe(false);
  });

  test("所属の一覧は、事業所が無い時と取得できなかった時に空になる", () => {
    expect(membershipsOf(currentOf(COMPANY_A, [COMPANY_A, COMPANY_B]))).toEqual([
      COMPANY_A,
      COMPANY_B,
    ]);
    expect(membershipsOf(unselectedOf([COMPANY_B]))).toEqual([COMPANY_B]);
    expect(membershipsOf(NO_COMPANY)).toEqual([]);
    expect(membershipsOf(unavailable)).toEqual([]);
  });

  test("page に関わる membership の key は、現在の事業所の id と役割の組が同じ時だけ等しい", () => {
    const TRICKY_IDS = ["", "none", "x", "x:OWNER", "a:b"];
    const ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;
    const states = [
      NO_COMPANY,
      unselectedOf([COMPANY_A]),
      unavailable,
      ...TRICKY_IDS.flatMap((companyId) =>
        ROLES.map((role) => currentOf({ ...COMPANY_A, companyId, role })),
      ),
    ];
    const pairOf = (state: CompanyMemberships) =>
      Option.match(maybeCurrentMembership(state), {
        onNone: () => "none",
        onSome: ({ companyId, role }) => JSON.stringify([companyId, role]),
      });
    for (const left of states) {
      for (const right of states) {
        expect(pageMembershipKeyOf(left) === pageMembershipKeyOf(right)).toBe(
          pairOf(left) === pairOf(right),
        );
      }
    }
  });
});
