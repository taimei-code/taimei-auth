import { expect } from "bun:test";
import { Effect } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { memberForTest } from "../../membership/__tests__/verified-for-test";
import { updateCompanyInfo } from "../update";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("coupd-test-");
const renamed = { name: "coupd-test-renamed", orgCode: "CORPORATE" } as const;

const scene = Effect.fnUntraced(function* (key: string) {
  const w = yield* world(key);
  const update = (companyId: string) =>
    updateCompanyInfo(memberForTest(w.owner.id, companyId, "OWNER"), renamed);
  const row = Effect.map(w.db.readCompany(w.co), (co) => [co?.name, co?.orgCode]);
  return { ...w, update, row, audits: auditPayloadsOf(w.owner.id, "company_updated") };
});

it("事業所の名前と区分を更新し、前後の値を company_updated に記帳する", function* () {
  const s = yield* scene("update");

  const { company } = yield* s.update(s.co);

  expect([company.name, company.orgCode]).toEqual(["coupd-test-renamed", "CORPORATE"]);
  expect(yield* s.row).toEqual(["coupd-test-renamed", "CORPORATE"]);
  expect(yield* s.audits).toEqual([
    {
      company_id: s.co,
      before: { name: "coupd-test-co-update", org_code: "PERSONAL" },
      after: { name: "coupd-test-renamed", org_code: "CORPORATE" },
    },
  ]);
});

it.each([
  ["削除済みの事業所", true],
  ["存在しない事業所", false],
])("%sの更新は NotFound で、行も audit も変えない", function* ([, deleted]) {
  const s = yield* scene(`missing-${Number(deleted)}`);
  if (deleted) yield* s.db.markCompanyDeleted(s.co);

  const failure = yield* Effect.flip(s.update(deleted ? s.co : "cmp_does_not_exist"));

  expect(failure._tag).toBe("NotFound");
  expect(yield* s.row).toEqual([`coupd-test-co-missing-${Number(deleted)}`, "PERSONAL"]);
  expect(yield* s.audits).toEqual([]);
});
