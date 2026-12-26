import { expect } from "bun:test";
import { Deferred, Effect } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { signalThenWait } from "../../__tests__/test-layers";
import { auditHeldOn } from "../../membership/__tests__/test-layers";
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

it("同時に 2 回変えると、2 件目の記録の変更前は、1 件目の変更後になる", function* () {
  const w = yield* world("twice");
  const member = memberForTest(w.owner.id, w.co, "OWNER");
  const rename = (name: string) => updateCompanyInfo(member, { name, orgCode: "PERSONAL" });
  const written = yield* Deferred.make<void>();
  const secondWaiting = yield* Deferred.make<void>();

  yield* Effect.all(
    [
      rename("coupd-test-first").pipe(
        Effect.provide(auditHeldOn("company_updated", signalThenWait(written, secondWaiting))),
      ),
      Deferred.await(written).pipe(Effect.andThen(rename("coupd-test-second"))),
    ],
    { concurrency: "unbounded" },
  );

  expect(yield* auditPayloadsOf(w.owner.id, "company_updated")).toMatchObject([
    { before: { name: "coupd-test-co-twice" }, after: { name: "coupd-test-first" } },
    { before: { name: "coupd-test-first" }, after: { name: "coupd-test-second" } },
  ]);
});

it("権限を確かめた後に OWNER でなくなっていたら、更新は Forbidden で、行も audit も変えない", function* () {
  const s = yield* scene("demoted");
  yield* s.db.setMembershipRole(s.owner.id, s.co, "ADMIN");

  expect((yield* Effect.flip(s.update(s.co)))._tag).toBe("Forbidden");
  expect(yield* s.row).toEqual(["coupd-test-co-demoted", "PERSONAL"]);
  expect(yield* s.audits).toEqual([]);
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
