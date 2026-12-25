import { Effect, Match } from "effect";
import type { Actor } from "../../account/actor-contract";
import { MfaTotpRepo } from "../../repositories";
import { NotEnabled } from "../errors";
import type { MfaRegistrationState } from "../policy";

export const requireEnabled = <Row>(state: MfaRegistrationState<Row>) =>
  Match.valueTags(state, {
    Unregistered: () => Effect.fail(new NotEnabled()),
    Unverified: () => Effect.fail(new NotEnabled()),
    Enabled: Effect.succeed,
  });

export const mfaChallengeRequired = Effect.fnUntraced(function* (userId: string) {
  const mfa = yield* MfaTotpRepo;
  return Match.valueTags(yield* mfa.readMfaVerification(userId), {
    Unregistered: () => false,
    Unverified: () => false,
    Enabled: () => true,
  });
});

export const readOwnedMfaStatus = Effect.fnUntraced(function* (actor: Pick<Actor, "id" | "email">) {
  const mfa = yield* MfaTotpRepo;
  return Match.valueTags(yield* mfa.readMfaStatusRow(actor.id), {
    Unregistered: () => ({ enabled: false, recoveryCodesRemaining: 0 }),
    Unverified: () => ({ enabled: false, recoveryCodesRemaining: 0 }),
    Enabled: ({ row }) => ({ enabled: true, recoveryCodesRemaining: row.unusedRecoveryCodes }),
  });
});
