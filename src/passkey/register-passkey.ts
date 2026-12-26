import { Effect } from "effect";
import type { PasskeySavingRefusal } from "@/db/repositories/passkey";
import type { Actor } from "../account/actor-contract";
import { appendAuditBestEffort, passkeyEntry } from "../audit/append";
import { generatePasskeyId } from "../id-generator";
import { PasskeyAlreadyRegistered, PasskeyLimitReached, PasskeyRejected } from "./errors";
import type { RegistrationResponse } from "./passkey-contract";
import { notifyPasskeyChanged } from "./notify-passkey-change";
import { isPasskeyLimitReached } from "./policy";
import { PasskeyRepo } from "../repositories";
import { isStorableCredentialId, registrationOptions, verifyRegistration } from "./webauthn";

export const issueRegistrationOptions = Effect.fnUntraced(function* (
  actor: Pick<Actor, "id" | "email">,
) {
  const owned = yield* PasskeyRepo.use((repo) => repo.listPasskeys(actor.id));
  if (isPasskeyLimitReached(owned.length)) return yield* new PasskeyLimitReached();
  return yield* registrationOptions({ userId: actor.id, email: actor.email }, owned);
});

const FAILURE_BY_SAVING_REFUSAL = {
  CredentialTaken: PasskeyAlreadyRegistered,
  LimitReached: PasskeyLimitReached,
  UserMissing: PasskeyRejected,
} satisfies Record<PasskeySavingRefusal, unknown>;

const OVERLAPPING_REGISTRATION_SETTLES = "500 millis";

const isSavedFor = Effect.fnUntraced(function* (userId: string, credentialId: string) {
  if (!isStorableCredentialId(credentialId)) return false;
  const isSavedNow = PasskeyRepo.use((repo) => repo.findPasskeyByCredentialId(credentialId)).pipe(
    Effect.map((saved) => saved?.userId === userId),
  );
  if (yield* isSavedNow) return true;
  yield* Effect.sleep(OVERLAPPING_REGISTRATION_SETTLES);
  return yield* isSavedNow;
});

export const registerPasskey = Effect.fnUntraced(function* (
  actor: Pick<Actor, "id" | "email">,
  response: RegistrationResponse,
  headers: Headers,
) {
  const verified = yield* verifyRegistration({ userId: actor.id, response }).pipe(
    Effect.catchTag("PasskeyRejected", (rejected) =>
      Effect.flatMap(isSavedFor(actor.id, response.id), (saved) =>
        Effect.fail(saved ? new PasskeyAlreadyRegistered() : rejected),
      ),
    ),
  );
  const id = generatePasskeyId();
  const saved = yield* PasskeyRepo.use((repo) =>
    repo.insertPasskey({
      id,
      userId: actor.id,
      credentialId: verified.credentialId,
      publicKey: verified.publicKey,
      counter: verified.counter,
      aaguid: verified.aaguid,
      transports: verified.transports,
    }),
  );
  if (typeof saved === "string") return yield* new FAILURE_BY_SAVING_REFUSAL[saved]();
  yield* appendAuditBestEffort(passkeyEntry("passkey_registered", actor.id, saved, headers));
  yield* notifyPasskeyChanged({ change: "registered", email: actor.email, aaguid: saved.aaguid });
});
