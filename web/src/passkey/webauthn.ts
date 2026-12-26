import { PasskeyAlreadyRegistered, PasskeyRejected } from "@core/passkey/errors";
import {
  AuthenticationResponse,
  type AuthenticationOptions,
  type RegistrationOptions,
  RegistrationResponse,
} from "@core/passkey/passkey-contract";
import { Clock, Data, Effect, Option, Predicate, Result, Schema } from "effect";

export class PasskeyCreationFailed extends Data.TaggedError("PasskeyCreationFailed") {}

class PasskeyAssertionFailed extends Data.TaggedError("PasskeyAssertionFailed") {}

type PasskeyCreation = Data.TaggedEnum<{
  Created: { readonly response: RegistrationResponse };
  Cancelled: {};
}>;
export const PasskeyCreation = Data.taggedEnum<PasskeyCreation>();

type PasskeyAssertion = Data.TaggedEnum<{
  Asserted: { readonly response: AuthenticationResponse };
  Cancelled: {};
}>;
export const PasskeyAssertion = Data.taggedEnum<PasskeyAssertion>();

const decodeRegistrationResponse = Schema.decodeUnknownEffect(RegistrationResponse);

const decodeAuthenticationResponse = Schema.decodeUnknownEffect(AuthenticationResponse);

const DIALOG_DISMISSED = "NotAllowedError";
const EXCLUDED_CREDENTIAL_FOUND = "InvalidStateError";
const CEREMONY_TIMER_SLACK_MS = 1000;
const NANOS_PER_MILLI = 1_000_000n;

const ceremonyExpired = (timeout: number | undefined, startedAt: bigint, endedAt: bigint) =>
  timeout !== undefined &&
  Number((endedAt - startedAt) / NANOS_PER_MILLI) >= timeout - CEREMONY_TIMER_SLACK_MS;

const hasWebAuthnWithJsonApis = (): boolean =>
  "PublicKeyCredential" in globalThis &&
  "parseCreationOptionsFromJSON" in PublicKeyCredential &&
  "parseRequestOptionsFromJSON" in PublicKeyCredential &&
  "toJSON" in PublicKeyCredential.prototype &&
  Predicate.hasProperty(navigator, "credentials") &&
  Predicate.hasProperty(navigator.credentials, "create") &&
  Predicate.hasProperty(navigator.credentials, "get");

const NO_EXTENSION_RESULTS: AuthenticationExtensionsClientOutputs = {};

const extensionResultsOf = (credential: PublicKeyCredential) => {
  try {
    return credential.getClientExtensionResults();
  } catch {
    return NO_EXTENSION_RESULTS;
  }
};

const toJSONWithExtensionResults = (credential: PublicKeyCredential): unknown => {
  const json = credential.toJSON();
  return {
    ...json,
    clientExtensionResults: json.clientExtensionResults ?? extensionResultsOf(credential),
  };
};

export const isPasskeySupported: Effect.Effect<boolean> = Effect.sync(hasWebAuthnWithJsonApis);

const nameOf = (cause: unknown) => (Predicate.hasProperty(cause, "name") ? cause.name : undefined);

type Ceremony<Response, Failure> = Readonly<{
  timeout: number | undefined;
  ask: (signal: AbortSignal) => Promise<Credential | null>;
  refusalOf: (cause: unknown) => Failure;
  expired: () => Failure;
  failed: () => Failure;
  decode: (json: unknown) => Effect.Effect<Response, Schema.SchemaError>;
}>;

const runCeremony = Effect.fnUntraced(function* <Response, Failure>({
  timeout,
  ask,
  refusalOf,
  expired,
  failed,
  decode,
}: Ceremony<Response, Failure>): Effect.fn.Return<Option.Option<Response>, Failure> {
  if (!(yield* isPasskeySupported)) {
    return yield* Effect.fail(failed());
  }
  const startedAt = yield* Clock.monotonicTimeNanos;
  const asked = yield* Effect.result(
    Effect.tryPromise({
      try: ask,
      catch: (cause) =>
        nameOf(cause) === DIALOG_DISMISSED ? Option.none() : Option.some(refusalOf(cause)),
    }),
  );
  if (Result.isFailure(asked)) {
    if (Option.isSome(asked.failure)) {
      return yield* Effect.fail(asked.failure.value);
    }
    const endedAt = yield* Clock.monotonicTimeNanos;
    return ceremonyExpired(timeout, startedAt, endedAt)
      ? yield* Effect.fail(expired())
      : Option.none();
  }
  const credential = asked.success;
  if (!(credential instanceof PublicKeyCredential)) {
    return yield* Effect.fail(failed());
  }
  const json = yield* Effect.try({
    try: () => toJSONWithExtensionResults(credential),
    catch: failed,
  });
  return Option.some(yield* decode(json).pipe(Effect.mapError(failed)));
});

export const createPasskey = (options: RegistrationOptions) =>
  runCeremony<
    RegistrationResponse,
    PasskeyAlreadyRegistered | PasskeyCreationFailed | PasskeyRejected
  >({
    timeout: options.timeout,
    ask: (signal) =>
      navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
        signal,
      }),
    refusalOf: (cause) =>
      nameOf(cause) === EXCLUDED_CREDENTIAL_FOUND
        ? new PasskeyAlreadyRegistered()
        : new PasskeyCreationFailed(),
    expired: () => new PasskeyRejected(),
    failed: () => new PasskeyCreationFailed(),
    decode: decodeRegistrationResponse,
  }).pipe(
    Effect.map(
      Option.match({
        onNone: () => PasskeyCreation.Cancelled(),
        onSome: (response) => PasskeyCreation.Created({ response }),
      }),
    ),
  );

export const getPasskey = (options: AuthenticationOptions) =>
  runCeremony({
    timeout: options.timeout,
    ask: (signal) =>
      navigator.credentials.get({
        publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
        signal,
      }),
    refusalOf: () => new PasskeyAssertionFailed(),
    expired: () => new PasskeyAssertionFailed(),
    failed: () => new PasskeyAssertionFailed(),
    decode: decodeAuthenticationResponse,
  }).pipe(
    Effect.map(
      Option.match({
        onNone: () => PasskeyAssertion.Cancelled(),
        onSome: (response) => PasskeyAssertion.Asserted({ response }),
      }),
    ),
  );

export const signalUnknownPasskey = (
  options: RegistrationOptions,
  { id: credentialId }: RegistrationResponse,
): Effect.Effect<void> => {
  const rpId = options.rp.id;
  return rpId === undefined || !("signalUnknownCredential" in PublicKeyCredential)
    ? Effect.void
    : Effect.tryPromise(() =>
        PublicKeyCredential.signalUnknownCredential({ rpId, credentialId }),
      ).pipe(Effect.ignore, Effect.forkDetach({ startImmediately: true }), Effect.asVoid);
};
