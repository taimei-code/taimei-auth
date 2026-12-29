import { expect } from "bun:test";
import { Effect } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { switchCurrentCompany } from "../current-company";
import { auditFailingOn } from "./test-layers";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("swco-test-");

const scene = Effect.fnUntraced(function* (key: string, hasCurrent = true) {
  const w = yield* world(key);
  const target = yield* w.db.seedCompany(`${key}-target`);
  if (hasCurrent) yield* w.db.setLastUsedCompany(w.owner.id, w.co);
  const switchTo = (companyId: string) => switchCurrentCompany({ userId: w.owner.id, companyId });
  const current = Effect.map(w.db.readUser(w.owner.id), (row) => row?.lastUsedCompanyId);
  const audits = auditPayloadsOf(w.owner.id, "company_switched");
  const joinTarget = w.db.seedMembership(w.owner.id, target, "MEMBER");
  return { ...w, target, switchTo, current, audits, joinTarget };
});

it.each([
  ["現在の事業所がある", true],
  ["現在の事業所が無い", false],
])(
  "%s利用者の切り替えは、現在の事業所を変え、直前の事業所を from にして company_switched を記帳する",
  function* ([, hasCurrent]) {
    const s = yield* scene(`switch-${Number(hasCurrent)}`, hasCurrent);
    yield* s.joinTarget;

    expect(yield* s.switchTo(s.target)).toEqual({ companyId: s.target });

    expect(yield* s.current).toBe(s.target);
    expect(yield* s.audits).toEqual([
      { from_company_id: hasCurrent ? s.co : null, to_company_id: s.target },
    ]);
  },
);

it("現在の事業所への切り替えは成功し、何も記帳しない", function* () {
  const s = yield* scene("same");

  expect(yield* s.switchTo(s.co)).toEqual({ companyId: s.co });

  expect([yield* s.current, yield* s.audits]).toEqual([s.co, []]);
});

it.each([
  ["所属の無い事業所", false],
  ["所属があっても削除済みの事業所", true],
])(
  "%sへの切り替えは Forbidden で、現在の事業所も audit も変えない",
  function* ([, joinedThenDeleted]) {
    const s = yield* scene(`rejected-${Number(joinedThenDeleted)}`);
    if (joinedThenDeleted) {
      yield* s.joinTarget;
      yield* s.db.markCompanyDeleted(s.target);
    }

    const failure = yield* Effect.flip(s.switchTo(s.target));

    expect(failure._tag).toBe("Forbidden");
    expect([yield* s.current, yield* s.audits]).toEqual([s.co, []]);
  },
);

it("company_switched の記帳に失敗すると、現在の事業所は変わらない", function* () {
  const s = yield* scene("audit-fail");
  yield* s.joinTarget;

  const switching = s.switchTo(s.target);
  yield* Effect.flip(switching.pipe(Effect.provide(auditFailingOn("company_switched"))));

  expect(yield* s.current).toBe(s.co);
});
