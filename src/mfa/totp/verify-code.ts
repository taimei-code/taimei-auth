import { Clock, Effect } from "effect";
import { InvalidCode } from "../errors";
import type { MfaCodeKind } from "../mfa-contract";
import { MfaTotpRepo } from "../../repositories";
import { codeCipher, decryptText, decryptValue, mfaKeyRing, secretCipher } from "./cipher";
import { requireEnabled } from "./registration";
import { matchTotpCode } from "./totp-engine";

type MatchedOwnedCode =
  | { kind: "totp"; enrollmentId: string; timestep: number }
  | { kind: "recovery_code"; enrollmentId: string; id: string };

export const matchOwnedCode = Effect.fnUntraced(function* (
  userId: string,
  input: { code: string; kind: MfaCodeKind },
) {
  const mfa = yield* MfaTotpRepo;
  const ring = yield* mfaKeyRing;

  const { row } = yield* requireEnabled(yield* mfa.findMfaTotp(userId));

  if (input.kind === "totp") {
    const secret = yield* Effect.promise(() => decryptValue(ring, secretCipher(row), userId));
    const timestep = matchTotpCode(secret, input.code, yield* Clock.currentTimeMillis);
    if (timestep === null || timestep <= row.lastUsedTimestep) return yield* new InvalidCode();
    return { kind: "totp", enrollmentId: row.enrollmentId, timestep } satisfies MatchedOwnedCode;
  }

  for (const candidate of yield* mfa.listUnusedRecoveryCodes(userId)) {
    const plain = yield* Effect.promise(() => decryptText(ring, codeCipher(candidate), userId));
    if (plain !== input.code) continue;
    return {
      kind: "recovery_code",
      enrollmentId: row.enrollmentId,
      id: candidate.id,
    } satisfies MatchedOwnedCode;
  }
  return yield* new InvalidCode();
});

export const consumeMatchedCode = Effect.fnUntraced(function* (
  userId: string,
  matched: MatchedOwnedCode,
) {
  const consumed = yield* MfaTotpRepo.use((mfa) =>
    matched.kind === "totp"
      ? mfa.consumeTotpTimestep({ userId, ...matched })
      : mfa.consumeRecoveryCode(userId, matched.id),
  );
  if (!consumed) return yield* new InvalidCode();
});
