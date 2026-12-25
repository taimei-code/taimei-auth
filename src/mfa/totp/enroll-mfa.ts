import { Effect, Match } from "effect";
import { customAlphabet } from "nanoid";
import type { MfaTotpRow } from "@/db/repositories/mfa-totp";
import { getAppName } from "../../email/settings";
import { generateEnrollmentId, generateRecoveryCodeId } from "../../id-generator";
import { MfaTotpRepo } from "../../repositories";
import { Transaction } from "../../transaction";
import { AlreadyEnabled, EnrollmentChanged } from "../errors";
import type { MfaRegistrationState, UnverifiedMfaRegistrationState } from "../policy";
import {
  codeCipher,
  decryptText,
  decryptValue,
  encryptValue,
  mfaKeyRing,
  secretCipher,
} from "./cipher";
import { buildTotpUri, generateTotpSecret } from "./totp-engine";
import type { Actor } from "../../account/actor-contract";

const recoveryCodeHalf = customAlphabet("abcdefghjkmnpqrstuvwxyz23456789", 5);

const generateRecoveryCodes = () =>
  Array.from({ length: 10 }, () => `${recoveryCodeHalf()}-${recoveryCodeHalf()}`);

const replayUnverifiedEnrollment = Effect.fnUntraced(function* (
  actor: Pick<Actor, "id" | "email">,
  { row }: UnverifiedMfaRegistrationState<MfaTotpRow>,
) {
  const ring = yield* mfaKeyRing;

  const secret = yield* Effect.promise(() => decryptValue(ring, secretCipher(row), actor.id));
  const stored = yield* MfaTotpRepo.use((mfa) => mfa.listUnusedRecoveryCodes(actor.id));
  const recoveryCodes = yield* Effect.forEach(
    stored,
    (code) => Effect.promise(() => decryptText(ring, codeCipher(code), actor.id)),
    { concurrency: "unbounded" },
  );

  return {
    enrollmentId: row.enrollmentId,
    totpUri: buildTotpUri({ issuer: getAppName(), accountLabel: actor.email, secret }),
    recoveryCodes,
  };
});

const settleRegistration = <A, E, R>(
  actor: Pick<Actor, "id" | "email">,
  registration: MfaRegistrationState<MfaTotpRow>,
  whenUnregistered: () => Effect.Effect<A, E, R>,
) =>
  Match.valueTags(registration, {
    Unregistered: whenUnregistered,
    Enabled: () => Effect.fail(new AlreadyEnabled()),
    Unverified: (pending) => replayUnverifiedEnrollment(actor, pending),
  });

const createEnrollment = Effect.fnUntraced(function* (input: {
  actor: Pick<Actor, "id" | "email">;
}) {
  const mfa = yield* MfaTotpRepo;
  const ring = yield* mfaKeyRing;
  const tx = yield* Transaction;

  const secret = generateTotpSecret();
  const recoveryCodes = generateRecoveryCodes();
  const enrollmentId = generateEnrollmentId();
  const encryptedSecret = yield* Effect.promise(() => encryptValue(ring, secret, input.actor.id));
  const encoder = new TextEncoder();
  const encryptedCodes = yield* Effect.forEach(
    recoveryCodes,
    (code) => Effect.promise(() => encryptValue(ring, encoder.encode(code), input.actor.id)),
    { concurrency: "unbounded" },
  );

  const won = yield* tx.run(
    Effect.fnUntraced(function* (t) {
      const inserted = yield* mfa.insertMfaTotpEnrollment(
        {
          userId: input.actor.id,
          enrollmentId,
          secretCiphertext: encryptedSecret.ciphertext,
          secretIv: encryptedSecret.iv,
          keyVersion: encryptedSecret.keyVersion,
        },
        t,
      );
      if (!inserted) return false;
      yield* mfa.insertRecoveryCodes(
        encryptedCodes.map((code, i) => ({
          id: generateRecoveryCodeId(i),
          userId: input.actor.id,
          codeCiphertext: code.ciphertext,
          codeIv: code.iv,
          keyVersion: code.keyVersion,
        })),
        t,
      );
      return true;
    }),
  );
  if (won) {
    return {
      enrollmentId,
      totpUri: buildTotpUri({ issuer: getAppName(), accountLabel: input.actor.email, secret }),
      recoveryCodes,
    };
  }

  return yield* settleRegistration(input.actor, yield* mfa.findMfaTotp(input.actor.id), () =>
    Effect.fail(new EnrollmentChanged()),
  );
});

export const enroll = Effect.fnUntraced(function* (input: { actor: Pick<Actor, "id" | "email"> }) {
  const mfa = yield* MfaTotpRepo;
  return yield* settleRegistration(input.actor, yield* mfa.findMfaTotp(input.actor.id), () =>
    createEnrollment(input),
  );
});
