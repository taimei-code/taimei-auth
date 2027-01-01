import { describe, expect } from "bun:test";
import { Effect } from "effect";
import { auditPayloadsOf, expectFailure } from "../../__tests__/live-runner";
import { dbSuite, world, type World } from "../../__tests__/scenario";
import { auditFailingOn } from "../../membership/__tests__/test-layers";
import { memberForTest } from "../../membership/__tests__/verified-for-test";
import { DbError } from "../../errors";
import { NotFoundOrNotPending } from "../errors";
import { revokeInvitation } from "../revoke";

const { it } = dbSuite("revinv-test-");

const revoke = (w: World, invitationId: string) =>
  revokeInvitation(memberForTest(w.owner.id, w.co, "ADMIN"), invitationId);
const audits = (w: World) => auditPayloadsOf(w.owner.id, "invitation_revoked");

describe("revokeInvitation", () => {
  it.each([
    ["期限の前", {}],
    ["期限切れ", { expiresAt: new Date(Date.now() - 3_600_000) }],
  ])(
    "%sの未対応の招待を取り消すと、取消済みになり invitation_revoked の audit を残す",
    function* ([, over]) {
      const w = yield* world("ok");
      const inv = yield* w.invite(over);

      yield* revoke(w, inv.id);

      expect((yield* w.db.readInvitation(inv.id))?.status).toBe("REVOKED");
      expect(yield* audits(w)).toEqual([
        { invitation_id: inv.id, company_id: w.co, revoked_by_user_id: w.owner.id },
      ]);
    },
  );

  it("取消の記帳に失敗すると、招待は未対応のまま戻る", function* () {
    const w = yield* world("rollback");
    const inv = yield* w.invite();

    const failed = revoke(w, inv.id).pipe(Effect.provide(auditFailingOn("invitation_revoked")));

    expect(yield* Effect.flip(failed)).toBeInstanceOf(DbError);
    expect((yield* w.db.readInvitation(inv.id))?.status).toBe("PENDING");
    expect(yield* audits(w)).toEqual([]);
  });

  it.each([
    ["取消済みの招待", { status: "REVOKED" as const, foreign: false, id: undefined }],
    ["受諾済みの招待", { status: "ACCEPTED" as const, foreign: false, id: undefined }],
    ["他の事業所の招待", { status: "PENDING" as const, foreign: true, id: undefined }],
    ["存在しない招待", { status: "PENDING" as const, foreign: false, id: "inv_missing" }],
  ])(
    "%sの取消は NotFoundOrNotPending になり、招待を変えず audit も残さない",
    function* ([, { status, foreign, id }]) {
      const w = yield* world("refused");
      const inv = yield* w.invite({ status });
      const revoker = foreign ? yield* world("foreign") : w;

      expectFailure(yield* Effect.flip(revoke(revoker, id ?? inv.id)), NotFoundOrNotPending);

      expect((yield* w.db.readInvitation(inv.id))?.status).toBe(status);
      expect(yield* audits(revoker)).toEqual([]);
    },
  );
});
