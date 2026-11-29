import type { Effect } from "effect";
import { Context } from "effect";
import type * as repo from "@/db/repositories/mfa-totp";
import type { DbError, LiftedModule } from "../../errors";
import type { MfaRegistrationState } from "../policy";
import type { MfaKeyRing } from "./cipher";

type ReadingRegistration = "findMfaTotp" | "readMfaVerification" | "readMfaStatusRow";

type Lifted = LiftedModule<typeof repo>;

type Parsed<Name extends ReadingRegistration> = (
  ...args: Parameters<Lifted[Name]>
) => Effect.Effect<
  MfaRegistrationState<NonNullable<Effect.Success<ReturnType<Lifted[Name]>>>>,
  DbError
>;

export class MfaTotpRepo extends Context.Service<
  MfaTotpRepo,
  Omit<Lifted, ReadingRegistration> & { readonly [Name in ReadingRegistration]: Parsed<Name> }
>()("taimei/MfaTotpRepo") {}

export class MfaKeyring extends Context.Service<
  MfaKeyring,
  { readonly ring: Effect.Effect<MfaKeyRing> }
>()("taimei/MfaKeyring") {}
