import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Effect, Record } from "effect";
import type { ActivationStatus } from "@/db/enums";
import { dbTest } from "../../__tests__/live-runner";
import { TestDb } from "../../__tests__/test-db";
import { MembershipRepo } from "../../membership/ports";
import { isActiveCompany } from "../policy";

const { run, cleanup } = dbTest("company-policy-test-");

const EVERY_STATUS = { ACTIVE: true, DELETED: true } as const satisfies Record.ReadonlyRecord<
  ActivationStatus,
  true
>;
const ACTIVATION_STATUSES = Record.keys(EVERY_STATUS);

describe("事業所が使えるかの判定は、使える事業所への所属を返す SQL と TypeScript で同じ向き", () => {
  beforeEach(cleanup);
  afterAll(cleanup);

  test("事業所の状態ごとに、isActiveCompany の答えは、その事業所への所属を所属の一覧が返すかと同じになる", () =>
    run(
      Effect.gen(function* () {
        const db = yield* TestDb;
        const verdicts: Array<{ status: string; byPolicy: boolean; bySql: boolean }> = [];
        for (const status of ACTIVATION_STATUSES) {
          const user = yield* db.seedUser(`direction-${status}`);
          const companyId = yield* db.seedCompany(`direction-${status}`);
          yield* db.seedMembership(user.id, companyId);
          if (status === "DELETED") yield* db.markCompanyDeleted(companyId);
          const row = yield* db.readCompany(companyId);
          if (!row) throw new Error("seed failed");

          const listed = yield* MembershipRepo.use((repo) =>
            repo.findActiveMembershipsByUserId(user.id),
          );
          verdicts.push({
            status,
            byPolicy: isActiveCompany(row),
            bySql: listed.some((membership) => membership.companyId === companyId),
          });
        }

        expect(verdicts.filter((v) => v.byPolicy !== v.bySql)).toEqual([]);
        expect(verdicts.filter((v) => v.byPolicy).map((v) => v.status)).toEqual(["ACTIVE"]);
      }),
    ));
});
