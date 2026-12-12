import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { auditPayloadOf, auditRowsFor, dbTest, expectFailure } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { NotFound } from "../../failures";
import { transferOwnership } from "../transfer-ownership";
import { transferGrantForTest } from "./verified-for-test";

const P = "trans-test-";
const { run, cleanup } = dbTest(P);

const transferToNobody = (actorUserId: string, companyId: string) =>
  Effect.flip(
    transferOwnership(
      transferGrantForTest({ actorUserId, toUserId: `${P}nonexistent-user`, companyId }),
    ),
  );

describe("transferOwnership", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("正常 委譲 → to は OWNER 昇格 / actor は ADMIN 降格 / ownership_transferred audit", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner");
        const admin = yield* db.seedUser("admin");
        const co = yield* db.seedCompany("h04");
        yield* db.seedMembership(owner.id, co, "OWNER");
        yield* db.seedMembership(admin.id, co, "ADMIN");

        yield* transferOwnership(
          transferGrantForTest({ actorUserId: owner.id, toUserId: admin.id, companyId: co }),
        );
        expect((yield* db.readMembership(admin.id, co))?.role).toBe("OWNER");
        expect((yield* db.readMembership(owner.id, co))?.role).toBe("ADMIN");

        const audits = yield* auditRowsFor(owner.id, "ownership_transferred");
        expect(audits.length).toBe(1);
        expect(audits[0]?.payload).toEqual({
          company_id: co,
          from_user_id: owner.id,
          to_user_id: admin.id,
        });
      }),
    ));

  test("二段委譲 A→B, 続いて B→C 両者 200 / 全 role 状態が期待通り", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const A = yield* db.seedUser("A");
        const B = yield* db.seedUser("B");
        const C = yield* db.seedUser("C");
        const co = yield* db.seedCompany("d04");
        yield* db.seedMembership(A.id, co, "OWNER");
        yield* db.seedMembership(B.id, co, "ADMIN");
        yield* db.seedMembership(C.id, co, "ADMIN");

        yield* transferOwnership(
          transferGrantForTest({ actorUserId: A.id, toUserId: B.id, companyId: co }),
        );
        yield* transferOwnership(
          transferGrantForTest({ actorUserId: B.id, toUserId: C.id, companyId: co }),
        );

        expect((yield* db.readMembership(A.id, co))?.role).toBe("ADMIN");
        expect((yield* db.readMembership(B.id, co))?.role).toBe("ADMIN");
        expect((yield* db.readMembership(C.id, co))?.role).toBe("OWNER");
      }),
    ));

  test("並行 transfer (同 companyId, 別 to) → FOR UPDATE 直列化 / OWNER≥1 不変条件維持 (OWNER≤1 は Guard の 403 が担う)", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner-race");
        const a = yield* db.seedUser("target-a");
        const b = yield* db.seedUser("target-b");
        const co = yield* db.seedCompany("race");
        yield* db.seedMembership(owner.id, co, "OWNER");
        yield* db.seedMembership(a.id, co, "ADMIN");
        yield* db.seedMembership(b.id, co, "ADMIN");

        const settled = yield* Effect.all(
          [
            Effect.exit(
              transferOwnership(
                transferGrantForTest({ actorUserId: owner.id, toUserId: a.id, companyId: co }),
              ),
            ),
            Effect.exit(
              transferOwnership(
                transferGrantForTest({ actorUserId: owner.id, toUserId: b.id, companyId: co }),
              ),
            ),
          ],
          { concurrency: "unbounded" },
        );
        for (const ex of settled) yield* ex;

        const rows = yield* db.readMembershipsOfCompany(co);
        const owners = rows.filter((r) => r.role === "OWNER");
        expect(owners.length).toBeGreaterThanOrEqual(1);
      }),
    ));

  test("mutation → audit の発火順 pin (audit payload の to は UPDATE 後の OWNER と一致)", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner-order");
        const to = yield* db.seedUser("to-order");
        const co = yield* db.seedCompany("h12");
        yield* db.seedMembership(owner.id, co, "OWNER");
        yield* db.seedMembership(to.id, co, "ADMIN");

        yield* transferOwnership(
          transferGrantForTest({ actorUserId: owner.id, toUserId: to.id, companyId: co }),
        );
        const audits = yield* auditRowsFor(owner.id, "ownership_transferred");
        const finalOwnerId = (yield* db.readMembership(to.id, co))?.role === "OWNER" ? to.id : null;
        const audit = audits[0];
        const payload = auditPayloadOf(audit);
        expect(payload.to_user_id).toBe(finalOwnerId);
      }),
    ));

  test("to が非 member (OWNER 2 名) → not_found / actor も他 OWNER も OWNER のまま / ownership_transferred audit なし", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("gone-actor");
        const other = yield* db.seedUser("gone-other");
        const co = yield* db.seedCompany("gone");
        yield* db.seedMembership(actor.id, co, "OWNER");
        yield* db.seedMembership(other.id, co, "OWNER");

        const e = yield* transferToNobody(actor.id, co);

        expectFailure(e, NotFound);
        expect((yield* db.readMembership(actor.id, co))?.role).toBe("OWNER");
        expect((yield* db.readMembership(other.id, co))?.role).toBe("OWNER");
        expect((yield* auditRowsFor(actor.id, "ownership_transferred")).length).toBe(0);
      }),
    ));

  test("to が非 member (OWNER 1 名) → last_owner ではなく not_found / actor は OWNER のまま", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const actor = yield* db.seedUser("sole-actor");
        const co = yield* db.seedCompany("sole");
        yield* db.seedMembership(actor.id, co, "OWNER");

        const e = yield* transferToNobody(actor.id, co);

        expectFailure(e, NotFound);
        expect((yield* db.readMembership(actor.id, co))?.role).toBe("OWNER");
      }),
    ));
});
