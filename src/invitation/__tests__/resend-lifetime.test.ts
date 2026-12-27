import { expect } from "bun:test";
import { Effect } from "effect";
import { drained } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { authApiWith } from "../../__tests__/test-layers";
import { inviteGrantForTest } from "../../membership/__tests__/verified-for-test";
import { createInvitation } from "../create";

const { it } = dbSuite("resend-lifetime-test-");
const HOUR_MS = 60 * 60 * 1000;

it("招待を送り直した時も、メールに書いた 24 時間のあいだ受諾できる", function* () {
  const w = yield* world("resend");
  const existing = yield* w.invite({
    role: "MEMBER",
    expiresAt: new Date(Date.now() + HOUR_MS),
  });
  const resentAt = Date.now();

  const { invitation, reused } = yield* drained(
    createInvitation(
      inviteGrantForTest({
        actorUserId: w.owner.id,
        companyId: w.co,
        email: existing.email,
        role: "MEMBER",
      }),
    ),
  ).pipe(Effect.provide(authApiWith(() => ({ signInMagicLink: () => Effect.void }))));

  const stored = yield* w.db.readInvitationsByEmail(w.co, existing.email);
  expect(reused).toBe(true);
  expect(stored).toMatchObject([
    { id: existing.id, status: "PENDING", expiresAt: invitation.expiresAt },
  ]);
  const lifetime = invitation.expiresAt.getTime() - resentAt;
  expect(lifetime).toBeGreaterThanOrEqual(24 * HOUR_MS);
  expect(lifetime).toBeLessThan(24 * HOUR_MS + 60_000);
});
