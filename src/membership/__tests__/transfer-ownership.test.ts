import { expect } from "bun:test";
import { ownerIdsOf } from "../../__tests__/test-db";
import { Effect, Exit } from "effect";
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

it("同じ OWNER から別の 2 人への並行の委譲は、1 件だけが成功し、残りは Forbidden で、OWNER は 1 人のまま", function* () {
  const w = yield* world("race");
  const first = yield* w.join("first", "ADMIN");
  const second = yield* w.join("second", "ADMIN");

  const exits = yield* Effect.forEach(
    [first, second],
    ({ id }) => Effect.exit(transfer(w.owner.id, id, w.co)),
    { concurrency: "unbounded" },
  );

  const refused = exits.filter(Exit.isFailure);
  expect(refused).toHaveLength(1);
  expect((yield* Effect.flip(refused[0] ?? Exit.void))._tag).toBe("Forbidden");
  expect(yield* ownerIdsOf(w.co)).toHaveLength(1);
  expect(yield* w.roleOf(w.owner)).toBe("ADMIN");
});

it.each([
  ["OWNER が 2 人", "OWNER"],
  ["OWNER が 1 人", "NONE"],
] as const)(
  "%sの事業所でも、所属の無い相手への委譲は LastOwner ではなく NotFound で、何も変えない",
  function* ([, otherRole]) {
    const w = yield* world(`gone-${otherRole.toLowerCase()}`);
    const other = yield* w.join("other", otherRole);

    const failure = yield* Effect.flip(transfer(w.owner.id, `${w.owner.id}-nobody`, w.co));

    expect(failure._tag).toBe("NotFound");
    expect([yield* w.roleOf(w.owner), yield* w.roleOf(other)]).toEqual([
      "OWNER",
      otherRole === "OWNER" ? "OWNER" : undefined,
    ]);
    expect(yield* auditPayloadsOf(w.owner.id, "ownership_transferred")).toEqual([]);
  },
);
