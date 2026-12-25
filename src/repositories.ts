import { Context, Effect, Layer } from "effect";
import * as auditRepo from "@/db/repositories/audit-log";
import * as companyRepo from "@/db/repositories/company";
import * as healthRepo from "@/db/repositories/health";
import * as invitationRepo from "@/db/repositories/invitation";
import * as membershipRepo from "@/db/repositories/membership";
import * as mfaTotpRepo from "@/db/repositories/mfa-totp";
import * as passkeyRepo from "@/db/repositories/passkey";
import * as userRepo from "@/db/repositories/user";
import { type DbError, liftAll, type LiftedModule } from "./errors";
import { type MfaRegistrationStateRow, parseMfaRegistrationState } from "./mfa/policy";

export class AuditLog extends Context.Service<AuditLog, LiftedModule<typeof auditRepo>>()(
  "taimei/AuditLog",
) {}
export class CompanyRepo extends Context.Service<CompanyRepo, LiftedModule<typeof companyRepo>>()(
  "taimei/CompanyRepo",
) {}
export class HealthRepo extends Context.Service<HealthRepo, LiftedModule<typeof healthRepo>>()(
  "taimei/HealthRepo",
) {}
export class InvitationRepo extends Context.Service<
  InvitationRepo,
  LiftedModule<typeof invitationRepo>
>()("taimei/InvitationRepo") {}
export class MembershipRepo extends Context.Service<
  MembershipRepo,
  LiftedModule<typeof membershipRepo>
>()("taimei/MembershipRepo") {}
export class PasskeyRepo extends Context.Service<PasskeyRepo, LiftedModule<typeof passkeyRepo>>()(
  "taimei/PasskeyRepo",
) {}
export class UserRepo extends Context.Service<UserRepo, LiftedModule<typeof userRepo>>()(
  "taimei/UserRepo",
) {}

const parsedRead =
  <Args extends unknown[], Row extends MfaRegistrationStateRow>(
    read: (...args: Args) => Effect.Effect<Row | undefined, DbError>,
  ) =>
  (...args: Args) =>
    Effect.map(read(...args), parseMfaRegistrationState);

const liftedMfaTotp = liftAll(mfaTotpRepo);

const mfaTotp = {
  ...liftedMfaTotp,
  findMfaTotp: parsedRead(liftedMfaTotp.findMfaTotp),
  readMfaVerification: parsedRead(liftedMfaTotp.readMfaVerification),
  readMfaStatusRow: parsedRead(liftedMfaTotp.readMfaStatusRow),
};

export class MfaTotpRepo extends Context.Service<MfaTotpRepo, typeof mfaTotp>()(
  "taimei/MfaTotpRepo",
) {}

export const RepositoriesLive = Layer.mergeAll(
  Layer.succeed(AuditLog, liftAll(auditRepo)),
  Layer.succeed(CompanyRepo, liftAll(companyRepo)),
  Layer.succeed(HealthRepo, liftAll(healthRepo)),
  Layer.succeed(InvitationRepo, liftAll(invitationRepo)),
  Layer.succeed(MembershipRepo, liftAll(membershipRepo)),
  Layer.succeed(MfaTotpRepo, mfaTotp),
  Layer.succeed(PasskeyRepo, liftAll(passkeyRepo)),
  Layer.succeed(UserRepo, liftAll(userRepo)),
);
