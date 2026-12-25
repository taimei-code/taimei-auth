import { expect, spyOn } from "bun:test";
import { Effect } from "effect";
import { requireRecentSignIn } from "../../account/reauthentication";
import { auditPayloadsOf, drained, withSpy } from "../../__tests__/live-runner";
import { dbSuite, world } from "../../__tests__/scenario";
import { requestHeaders, TEST_CLIENT_IP, TEST_USER_AGENT } from "../../__tests__/session-helpers";
import { acceptInvitation } from "../../invitation/accept";
import { acceptGrantForTest } from "../../membership/__tests__/verified-for-test";
import { enableMfaFor, totpCode } from "../../mfa/__tests__/helpers";
import { disable } from "../../mfa/totp/disable-mfa";

const { it } = dbSuite("audit-entries-");
const client = { ip: TEST_CLIENT_IP, userAgent: TEST_USER_AGENT };

it("MFA の有効化と無効化は、request の IP と User-Agent だけを payload に記帳する", function* () {
  const w = yield* world("mfa");
  const enabled = yield* drained(enableMfaFor(w.owner));

  yield* drained(
    disable({
      actor: enabled.actor,
      headers: enabled.session.headers,
      code: yield* totpCode(enabled.secret, 1),
      kind: "totp",
    }),
  );

  expect(yield* auditPayloadsOf(w.owner.id, "mfa_enabled")).toEqual([client]);
  expect(yield* auditPayloadsOf(w.owner.id, "mfa_disabled")).toEqual([client]);
});

it("再認証の拒否は、操作と request の IP と User-Agent だけを payload に記帳する", function* () {
  const w = yield* world("reauth");

  yield* Effect.flip(
    requireRecentSignIn({
      actor: w.owner,
      session: { issuedAt: new Date(0) },
      operation: "mfa_enroll",
      headers: requestHeaders(),
    }),
  );

  expect(yield* auditPayloadsOf(w.owner.id, "reauthentication_rejected")).toEqual([
    { operation: "mfa_enroll", ...client },
  ]);
});

it("招待の受諾の拒否は、招待と招待者の状態と理由だけを payload に記帳し、email を含めない", function* () {
  const w = yield* world("rejected");
  const invitee = yield* w.join("invitee", "NONE");
  const seeded = yield* w.invite({ email: invitee.email, role: "OWNER" });
  yield* w.db.setMembershipRole(w.owner.id, w.co, "ADMIN");
  const invitation = yield* w.db.readInvitationByToken(seeded.token);
  if (!invitation) return yield* Effect.die(new Error("招待を作れなかった"));

  yield* withSpy(
    () => spyOn(console, "warn").mockImplementation(() => {}),
    () => Effect.flip(acceptInvitation(acceptGrantForTest({ actor: invitee, invitation }))),
  );

  expect(yield* auditPayloadsOf(invitee.id, "invitation_accept_rejected")).toEqual([
    {
      invitation_id: seeded.id,
      company_id: w.co,
      invited_by_user_id: w.owner.id,
      attempted_role: "OWNER",
      inviter: { _tag: "Demoted", role: "ADMIN" },
      reason: "inviter_not_owner_or_missing",
    },
  ]);
});
