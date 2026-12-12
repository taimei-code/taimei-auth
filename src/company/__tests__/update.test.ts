import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { decodeUnknownRecord } from "../../__tests__/config-invariant-helpers";
import { NotFound } from "../../failures";
import { auditPayloadOf, auditRowsFor, dbTest, expectFailure } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { updateCompanyInfo } from "../update";
import { memberForTest } from "../../membership/__tests__/verified-for-test";

const P = "coupd-test-";
const { run, cleanup } = dbTest(P);

describe("updateCompanyInfo", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("正常 更新 → company 行更新 / company_updated audit に before/after diff", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner");
        const co = yield* db.seedCompany("h03");
        yield* db.seedMembership(owner.id, co, "OWNER");
        const before = yield* db.readCompany(co);
        if (!before) throw new Error("seed failed");

        const result = yield* updateCompanyInfo(memberForTest(owner.id, co, "OWNER"), {
          name: `${P}renamed`,
          orgCode: "CORPORATE",
        });
        expect(result.company.name).toBe(`${P}renamed`);
        expect(result.company.orgCode).toBe("CORPORATE");

        const after = yield* db.readCompany(co);
        expect(after?.name).toBe(`${P}renamed`);
        expect(after?.orgCode).toBe("CORPORATE");

        const audits = yield* auditRowsFor(owner.id, "company_updated");
        expect(audits.length).toBe(1);
        expect(audits[0]?.payload).toEqual({
          company_id: co,
          before: { name: before.name, org_code: before.orgCode },
          after: { name: `${P}renamed`, org_code: "CORPORATE" },
        });
      }),
    ));

  test("inactive company → not_found Result / update rollback / audit 発火なし", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner");
        const co = yield* db.seedCompany("d06");
        yield* db.seedMembership(owner.id, co, "OWNER");
        yield* db.markCompanyDeleted(co);

        const e = yield* Effect.flip(
          updateCompanyInfo(memberForTest(owner.id, co, "OWNER"), {
            name: `${P}renamed`,
            orgCode: "CORPORATE",
          }),
        );
        expectFailure(e, NotFound);

        const after = yield* db.readCompany(co);
        expect(after?.name).toBe(`${P}co-d06`);
        expect(after?.activationStatus).toBe("DELETED");
        expect((yield* auditRowsFor(owner.id, "company_updated")).length).toBe(0);
      }),
    ));

  test("not_found 経路の rollback → mutation なし + audit 非発火", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner");
        const co = yield* db.seedCompany("e11-existing");
        yield* db.seedMembership(owner.id, co, "OWNER");

        const e = yield* Effect.flip(
          updateCompanyInfo(memberForTest(owner.id, `${P}nonexistent`, "OWNER"), {
            name: `${P}renamed`,
            orgCode: "CORPORATE",
          }),
        );
        expectFailure(e, NotFound);
        expect((yield* auditRowsFor(owner.id, "company_updated")).length).toBe(0);
      }),
    ));

  test("mutation → audit 発火順 pin (audit.payload.after が UPDATE 完了後の DB state と一致)", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const owner = yield* db.seedUser("owner-order");
        const co = yield* db.seedCompany("h12", "PERSONAL");
        yield* db.seedMembership(owner.id, co, "OWNER");

        const result = yield* updateCompanyInfo(memberForTest(owner.id, co, "OWNER"), {
          name: `${P}h12-renamed`,
          orgCode: "CORPORATE",
        });
        expect(result.company.name).toBe(`${P}h12-renamed`);

        const after = yield* db.readCompany(co);
        const audit = (yield* auditRowsFor(owner.id, "company_updated"))[0];
        const payloadAfter = decodeUnknownRecord(auditPayloadOf(audit).after);
        expect(payloadAfter.name).toBe(after?.name);
        expect(payloadAfter.org_code).toBe(after?.orgCode);
      }),
    ));
});
