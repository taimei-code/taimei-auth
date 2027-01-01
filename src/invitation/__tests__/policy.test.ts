import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { inTx } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { isAcceptableAt } from "../policy";
import { CompanyRepo, InvitationRepo } from "../../repositories";

const { it } = dbSuite("policy-test-");

const STATUSES = ["PENDING", "ACCEPTED", "REVOKED"] as const;
const EXPIRY_OFFSETS = [
  ["期限の前", 60_000],
  ["期限がちょうど今", 0],
  ["期限の後", -60_000],
] as const;

describe("受諾できる招待の判定", () => {
  it("状態 3 値と期限の前・ちょうど今・後の 9 通りで、isAcceptableAt と repository の一覧・検索の SQL が真にするのは、未対応で期限の前の 1 通りだけ", function* () {
    const w = yield* world("matrix");
    const repo = yield* InvitationRepo;
    const now = new Date(Date.now() + 3_600_000);
    const seeded = yield* Effect.forEach(
      STATUSES.flatMap((status) =>
        EXPIRY_OFFSETS.map(([label, offset]) => ({ status, label, offset })),
      ),
      ({ status, label, offset }) =>
        Effect.map(
          w.invite({
            email: w.db.ids.email(`matrix-${status}-${offset}`),
            status,
            expiresAt: new Date(now.getTime() + offset),
          }),
          (inv) => ({ ...inv, case: `${status} ${label}` }),
        ),
    );
    const listed = new Set((yield* repo.listPendingInvitations(w.co, now)).map((row) => row.id));

    const companies = yield* CompanyRepo;
    const searched = yield* inTx(
      Effect.fnUntraced(function* (t) {
        const locked = yield* companies.lockCompanyById(t, w.co);
        if (!locked) throw new Error("seed failed");
        return yield* Effect.forEach(seeded, (inv) =>
          repo.listPendingInvitationsToInvitee(locked, { email: inv.email, role: "MEMBER" }, now),
        );
      }),
    );
    const found = new Set(searched.flat().map((row) => row.invitation.id));

    const verdicts = yield* Effect.forEach(seeded, (inv) =>
      Effect.gen(function* () {
        const row = yield* w.db.readInvitationByToken(inv.token);
        if (!row) throw new Error("seed failed");
        return {
          case: inv.case,
          byPolicy: isAcceptableAt(row, now.getTime()),
          byList: listed.has(row.id),
          bySearch: found.has(row.id),
        };
      }),
    );

    expect(verdicts.filter((v) => v.byPolicy || v.byList || v.bySearch)).toEqual([
      { case: "PENDING 期限の前", byPolicy: true, byList: true, bySearch: true },
    ]);
  });
});
