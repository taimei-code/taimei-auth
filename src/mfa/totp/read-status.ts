import { Effect, Match } from "effect";
import { MfaTotpRepo } from "./ports";
import type { Actor } from "../../account/actor-contract";

export const readOwnedMfaStatus = Effect.fnUntraced(function* (actor: Pick<Actor, "id" | "email">) {
  const mfa = yield* MfaTotpRepo;
  return Match.valueTags(yield* mfa.readMfaStatusRow(actor.id), {
    Unregistered: () => ({ enabled: false, recoveryCodesRemaining: 0 }),
    Unverified: () => ({ enabled: false, recoveryCodesRemaining: 0 }),
    Enabled: ({ row }) => ({ enabled: true, recoveryCodesRemaining: row.unusedRecoveryCodes }),
  });
});
