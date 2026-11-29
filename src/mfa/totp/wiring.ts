import { Effect, Layer } from "effect";
import * as repo from "@/db/repositories/mfa-totp";
import type { DbError } from "../../errors";
import { liftAll } from "../../errors";
import { type MfaRegistrationStateRow, parseMfaRegistrationState } from "../policy";
import { type MfaKeyRing, parseMfaKeyRing } from "./cipher";
import { MfaKeyring, MfaTotpRepo } from "./ports";

const parsedRead =
  <Args extends unknown[], Row extends MfaRegistrationStateRow>(
    read: (...args: Args) => Effect.Effect<Row | undefined, DbError>,
  ) =>
  (...args: Args) =>
    Effect.map(read(...args), parseMfaRegistrationState);

const lifted = liftAll(repo);

const MfaTotpRepoLive = Layer.succeed(MfaTotpRepo, {
  ...lifted,
  findMfaTotp: parsedRead(lifted.findMfaTotp),
  readMfaVerification: parsedRead(lifted.readMfaVerification),
  readMfaStatusRow: parsedRead(lifted.readMfaStatusRow),
});

let cached: MfaKeyRing | undefined;

const MfaKeyringLive = Layer.succeed(
  MfaKeyring,
  MfaKeyring.of({
    ring: Effect.sync(() => (cached ??= parseMfaKeyRing(process.env.MFA_TOTP_ENCRYPTION_KEYS))),
  }),
);

export const MfaLayers = Layer.mergeAll(MfaTotpRepoLive, MfaKeyringLive);
