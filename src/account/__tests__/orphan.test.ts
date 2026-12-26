import { expect } from "bun:test";
import { Deferred, Effect, Exit } from "effect";
import { auditPayloadsOf, inTx } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { createSessionFor } from "../../__tests__/session-helpers";
import { TestDb } from "../../__tests__/test-db";
import { holdUntilReleased } from "../../__tests__/test-layers";
import { storedSessionsOf } from "../../__tests__/test-ttl-store";
import { addCompany } from "../../company/create";
import { auditHeldOn } from "../../membership/__tests__/test-layers";
import { removalGrantForTest } from "../../membership/__tests__/verified-for-test";
import { removeMember } from "../../membership/remove";
import { deleteAccountIfOrphaned } from "../orphan";

const { it } = dbSuite("orphan-test-");

const check = (userId: string) => inTx((tx) => deleteAccountIfOrphaned(userId, tx, "sweep"));

it.each([
  ["所属の無い user は消し", "NONE", "deleted"],
  ["使える事業所に所属する user は残し", "ACTIVE", "kept"],
  ["削除済みの事業所の所属だけが残る user は消し", "DELETED", "deleted"],
  ["存在しない user には何もせず", "ABSENT", "kept"],
] as const)("%s、account_delete は消した時だけ記帳する", function* ([, state, expected]) {
  const w = yield* world(state.toLowerCase());
  const user = yield* w.join("subject", "NONE");
  if (state === "ACTIVE" || state === "DELETED") yield* w.db.seedMembership(user.id, w.co);
  if (state === "DELETED") yield* w.db.markCompanyDeleted(w.co);
  const userId = state === "ABSENT" ? w.db.ids.userId("absent") : user.id;

  expect(yield* check(userId)).toBe(expected);

  if (state !== "ABSENT") {
    expect((yield* w.db.readUser(userId)) === undefined).toBe(expected === "deleted");
  }
  expect(yield* auditPayloadsOf(userId, "account_delete")).toHaveLength(
    expected === "deleted" ? 1 : 0,
  );
});

it("tx の中では TTL store の session に触れず、commit の後に消した user の session だけを消す", function* () {
  const w = yield* world("store");
  const orphan = yield* w.join("orphan", "NONE");
  const sessions = [
    { userId: orphan.id, token: (yield* createSessionFor(orphan.id)).token },
    { userId: w.owner.id, token: (yield* createSessionFor(w.owner.id)).token },
  ];
  const live = { session: true, index: true };

  const insideTx = yield* inTx((tx) =>
    Effect.all([
      deleteAccountIfOrphaned(orphan.id, tx, "sweep"),
      deleteAccountIfOrphaned(w.owner.id, tx, "sweep"),
    ]).pipe(Effect.andThen(storedSessionsOf(sessions))),
  );

  expect(insideTx).toEqual([live, live]);
  expect(yield* storedSessionsOf(sessions)).toEqual([{ session: false, index: false }, live]);
});

it.each([
  ["最後の所属を除名される", true],
  ["どこにも所属していない", false],
])("%s user が事業所を追加中なら、追加の commit を待って数え、user と追加した事業所が残る", function* ([
  ,
  member,
]) {
  const w = yield* world(`add-${Number(member)}`);
  const user = yield* w.join("subject", member ? "MEMBER" : "NONE");
  const written = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const adding = addCompany(user.id, {
    name: w.db.ids.companyName("added"),
    orgCode: "PERSONAL",
  }).pipe(Effect.provide(auditHeldOn("company_created", holdUntilReleased(written, release))));
  const removal = removeMember(
    removalGrantForTest({
      actorUserId: w.owner.id,
      targetUserId: user.id,
      companyId: w.co,
      targetRole: "MEMBER",
    }),
  ).pipe(Effect.map(({ accountDeleted }) => (accountDeleted ? "deleted" : "kept")));
  const counting = Deferred.await(written).pipe(Effect.andThen(member ? removal : check(user.id)));
  const releaseShortlyAfterWrite = Deferred.await(written).pipe(
    Effect.andThen(Effect.sleep("50 millis")),
    Effect.andThen(Deferred.succeed(release, undefined)),
  );

  const [added, counted] = yield* Effect.all([adding, counting, releaseShortlyAfterWrite], {
    concurrency: "unbounded",
  });

  expect(counted).toBe("kept");
  expect(yield* w.db.readUser(user.id)).toBeDefined();
  expect((yield* w.db.readMembership(user.id, added.company.id))?.role).toBe("OWNER");
});

it("消された後の user の事業所の追加は失敗し、事業所の行を残さない", function* () {
  const db = yield* TestDb;
  const user = yield* db.seedUser("gone");
  expect(yield* check(user.id)).toBe("deleted");
  const name = db.ids.companyName("gone");

  const exit = yield* Effect.exit(addCompany(user.id, { name, orgCode: "PERSONAL" }));

  expect(Exit.isFailure(exit)).toBe(true);
  expect(yield* db.readCompanyIdsByName(name)).toEqual([]);
});
