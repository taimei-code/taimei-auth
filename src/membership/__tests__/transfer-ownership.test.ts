import { expect } from "bun:test";
import { Effect } from "effect";
import { dbSuite, world } from "../../__tests__/scenario";
import { transferOwnership } from "../transfer-ownership";
import { transferGrantForTest } from "./verified-for-test";
import { auditPayloadsOf } from "../../__tests__/live-runner";

const { it } = dbSuite("trans-test-");

const transfer = (actorUserId: string, toUserId: string, companyId: string) =>
  transferOwnership(transferGrantForTest({ actorUserId, toUserId, companyId }));

it("委譲すると相手が OWNER に、本人が ADMIN になり、ownership_transferred を記帳する", function* () {
  const w = yield* world("done");
  const admin = yield* w.join("admin", "ADMIN");

  yield* transfer(w.owner.id, admin.id, w.co);

  expect([yield* w.roleOf(admin), yield* w.roleOf(w.owner)]).toEqual(["OWNER", "ADMIN"]);
  expect(yield* auditPayloadsOf(w.owner.id, "ownership_transferred")).toEqual([
    { company_id: w.co, from_user_id: w.owner.id, to_user_id: admin.id },
  ]);
});

it("同じ OWNER から別の 2 人への並行の委譲は、どちらも成功し、本人は ADMIN になる", function* () {
  const w = yield* world("race");
  const first = yield* w.join("first", "ADMIN");
  const second = yield* w.join("second", "ADMIN");

  yield* Effect.all([transfer(w.owner.id, first.id, w.co), transfer(w.owner.id, second.id, w.co)], {
    concurrency: "unbounded",
  });

  expect([yield* w.roleOf(first), yield* w.roleOf(second), yield* w.roleOf(w.owner)]).toEqual([
    "OWNER",
    "OWNER",
    "ADMIN",
  ]);
});

it.each([
  ["OWNER が 2 人", "OWNER"],
  ["OWNER が 1 人", "NONE"],
] as const)("%sの事業所でも、所属の無い相手への委譲は LastOwner ではなく NotFound で、何も変えない", function* ([
  ,
  otherRole,
]) {
  const w = yield* world(`gone-${otherRole.toLowerCase()}`);
  const other = yield* w.join("other", otherRole);

  const failure = yield* Effect.flip(transfer(w.owner.id, `${w.owner.id}-nobody`, w.co));

  expect(failure._tag).toBe("NotFound");
  expect([yield* w.roleOf(w.owner), yield* w.roleOf(other)]).toEqual([
    "OWNER",
    otherRole === "OWNER" ? "OWNER" : undefined,
  ]);
  expect(yield* auditPayloadsOf(w.owner.id, "ownership_transferred")).toEqual([]);
});
