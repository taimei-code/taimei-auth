import { Effect, Match } from "effect";
import { MfaTotpRepo } from "./ports";

export const mfaChallengeRequired = Effect.fnUntraced(function* (userId: string) {
  const mfa = yield* MfaTotpRepo;
  return Match.valueTags(yield* mfa.readMfaVerification(userId), {
    Unregistered: () => false,
    Unverified: () => false,
    Enabled: () => true,
  });
});
