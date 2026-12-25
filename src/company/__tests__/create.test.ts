import { expect } from "bun:test";
import { Effect } from "effect";
import type { OrgCode } from "@/db/enums";
import { dbSuite } from "../../__tests__/scenario";
import { TestDb } from "../../__tests__/test-db";
import { addCompany, createSignupCompany } from "../create";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("create-test-");

const scene = Effect.fnUntraced(function* (key: string) {
  const db = yield* TestDb;
  const user = yield* db.seedUser(key);
  const input = (name: string, orgCode: OrgCode) => ({ name: db.ids.companyName(name), orgCode });
  const current = Effect.map(db.readUser(user.id), (row) => row?.lastUsedCompanyId);
  const audits = auditPayloadsOf(user.id, "company_created");
  return { db, userId: user.id, input, current, audits };
});

it("所属の無い user の最初の作成は、本人を OWNER にして現在の事業所にし、company_created を記帳する", function* () {
  const s = yield* scene("signup");
  const input = s.input("signup", "CORPORATE");

  const { company, membership } = yield* createSignupCompany(s.userId, input);

  expect([company.activationStatus, membership.role]).toEqual(["ACTIVE", "OWNER"]);
  expect(yield* s.current).toBe(company.id);
  expect(yield* s.audits).toEqual([
    {
      company_id: company.id,
      name: input.name,
      org_code: "CORPORATE",
      created_by_user_id: s.userId,
    },
  ]);
});

it("使える所属があれば、最初の作成は AlreadyExists で何も作らない", function* () {
  const s = yield* scene("duplicate");
  yield* createSignupCompany(s.userId, s.input("first", "PERSONAL"));

  const failure = yield* Effect.flip(createSignupCompany(s.userId, s.input("second", "PERSONAL")));

  expect(failure._tag).toBe("AlreadyExists");
  expect(yield* s.db.readMemberships(s.userId)).toHaveLength(1);
});

it("所属する事業所がすべて削除済みなら、最初の作成をもう一度できる", function* () {
  const s = yield* scene("after-delete");
  const first = yield* createSignupCompany(s.userId, s.input("first", "PERSONAL"));
  yield* s.db.markCompanyDeleted(first.company.id);

  const second = yield* createSignupCompany(s.userId, s.input("second", "CORPORATE"));

  expect(second.membership.role).toBe("OWNER");
  expect(yield* s.current).toBe(second.company.id);
});

it("事業所の追加は所属があってもでき、個人事業主も 2 つ持てて、追加した方が現在の事業所になる", function* () {
  const s = yield* scene("add");
  const first = yield* createSignupCompany(s.userId, s.input("first", "PERSONAL"));
  const input = s.input("added", "PERSONAL");

  const added = yield* addCompany(s.userId, input);

  expect([added.membership.role, added.company.orgCode]).toEqual(["OWNER", "PERSONAL"]);
  expect(added.company.id).not.toBe(first.company.id);
  expect(yield* s.db.readMemberships(s.userId)).toHaveLength(2);
  expect(yield* s.current).toBe(added.company.id);
  const expected = {
    company_id: added.company.id,
    name: input.name,
    org_code: "PERSONAL",
    created_by_user_id: s.userId,
  };
  expect<unknown>(yield* s.audits).toEqual(expect.arrayContaining([expected]));
});
