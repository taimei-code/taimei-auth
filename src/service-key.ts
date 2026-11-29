import { createHash, timingSafeEqual } from "node:crypto";
import { Effect } from "effect";
import { ServiceKeyMisconfigured, ServiceKeyRejected } from "./failures";

export type ServiceKeys =
  | { readonly _tag: "Unset" }
  | { readonly _tag: "ActiveOnly"; readonly active: string }
  | { readonly _tag: "Rotating"; readonly active: string; readonly previous: string }
  | { readonly _tag: "PreviousOnly"; readonly previous: string };

type MisconfiguredServiceKeys = Extract<ServiceKeys, { readonly _tag: "Unset" | "PreviousOnly" }>;

export function parseServiceKeys(
  active: string | undefined,
  previous: string | undefined,
): ServiceKeys {
  if (active && previous) return { _tag: "Rotating", active, previous };
  if (active) return { _tag: "ActiveOnly", active };
  if (previous) return { _tag: "PreviousOnly", previous };
  return { _tag: "Unset" };
}

export function serviceKeysFromEnv(): ServiceKeys {
  return parseServiceKeys(process.env.AUTH_SERVICE_KEY, process.env.AUTH_SERVICE_KEY_PREVIOUS);
}

export function isMisconfigured(keys: ServiceKeys): keys is MisconfiguredServiceKeys {
  return keys._tag === "Unset" || keys._tag === "PreviousOnly";
}

const acceptedKeys = (keys: Exclude<ServiceKeys, MisconfiguredServiceKeys>): readonly string[] =>
  keys._tag === "Rotating" ? [keys.active, keys.previous] : [keys.active];

type ServiceKeyError = ServiceKeyRejected | ServiceKeyMisconfigured;

const sha256 = (value: string) => new Uint8Array(createHash("sha256").update(value).digest());

const matchesInConstantTime = (presented: string, accepted: readonly string[]): boolean => {
  const presentedDigest = sha256(presented);
  return accepted.some((key) => timingSafeEqual(sha256(key), presentedDigest));
};

export const verifyServiceKey = (
  presented: string | undefined,
): Effect.Effect<void, ServiceKeyError> =>
  Effect.suspend<void, ServiceKeyError, never>(() => {
    const keys = serviceKeysFromEnv();
    if (isMisconfigured(keys)) return new ServiceKeyMisconfigured();
    return presented && matchesInConstantTime(presented, acceptedKeys(keys))
      ? Effect.void
      : new ServiceKeyRejected();
  });
