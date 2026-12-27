import { expect } from "bun:test";
import { Effect } from "effect";
import { drained, envForEachTest } from "../../__tests__/live-runner";
import { dbSuite } from "../../__tests__/scenario";
import { seedUser, TestDb } from "../../__tests__/test-db";
import { authApiWith } from "../../__tests__/test-layers";
import { testKvStore } from "../../__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, attemptBudgetKey } from "../../attempt-budget";
import { addCompany } from "../../company/create";
import { inviteGrantForTest } from "../../membership/__tests__/verified-for-test";
import { createInvitation } from "../create";

const PREFIX = "invitations-per-person-";
const { it } = dbSuite(PREFIX);
envForEachTest({ INVITATION_HOURLY_LIMIT_PER_COMPANY: "2" });

it("事業所を作り足しても、1 人が 1 時間に送れる招待の数は、1 時間の上限を超えない", function* () {
  const db = yield* TestDb;
  const sender = yield* seedUser("sender");
  testKvStore.delete(attemptBudgetKey(ATTEMPT_BUDGETS.invitationsPerUserHour, sender.id));

  const sendTwoFromNewCompany = Effect.fnUntraced(function* (name: string) {
    const { company } = yield* addCompany(sender.id, {
      name: `${PREFIX}co-${name}`,
      orgCode: "PERSONAL",
    });
    return yield* Effect.forEach(["a", "b"], (invitee) =>
      drained(
        createInvitation(
          inviteGrantForTest({
            actorUserId: sender.id,
            companyId: company.id,
            email: db.ids.email(`${name}-${invitee}`),
            role: "MEMBER",
          }),
        ),
      ).pipe(
        Effect.as("sent"),
        Effect.catchTag("RateLimited", ({ _tag }) => Effect.succeed(_tag)),
        Effect.provide(authApiWith(() => ({ signInMagicLink: () => Effect.void }))),
      ),
    );
  });

  expect(yield* Effect.forEach(["first", "second", "third"], sendTwoFromNewCompany)).toEqual([
    ["sent", "sent"],
    ["RateLimited", "RateLimited"],
    ["RateLimited", "RateLimited"],
  ]);
});
