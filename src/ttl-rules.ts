import { withNewestUser } from "./session-copy";
import { mergeSessionIndex } from "./session-index";

export type Entry = { value: string; expiresAt: number | null };
export type Step = { readonly next: Entry | null | "keep"; readonly value: string | null };
export type Change = (stored: Entry | null | undefined, now: number) => Step;

export const liveEntry = (stored: Entry | null | undefined, now: number): Entry | null =>
  stored && (stored.expiresAt === null || stored.expiresAt > now) ? stored : null;

const liveValue = (stored: Entry | null | undefined, now: number) =>
  liveEntry(stored, now)?.value ?? null;

const ENDED_SESSION = "ended-session";
const ENDED_SESSION_KEPT_SECONDS = 10 * 60;

const COUNT = /^\d+$/;

const expiring = (value: string, now: number, ttlSec: number | undefined): Entry => {
  if (ttlSec === undefined) return { value, expiresAt: null };
  const expiresAt = now + ttlSec * 1000;
  if (!Number.isFinite(expiresAt)) throw new Error(`TTL が有限の秒数でない: ${ttlSec}`);
  return { value, expiresAt };
};

const set =
  (value: string, ttlSec: number | undefined): Change =>
  (_, now) => ({ next: expiring(value, now, ttlSec), value: null });

type TtlRules = {
  get: Change;
  set: (value: string, ttlSec: number | undefined) => Change;
  delete: Change;
  getAndDelete: Change;
  writeSession: (value: string, ttlSec: number | undefined) => Change;
  endSession: Change;
  mergeSessionIndex: (incoming: string) => Change;
  incrementWindow: (windowSec: number) => Change;
};

export const ttlRules: TtlRules = {
  get: (stored, now) => {
    const value = liveValue(stored, now);
    return { next: "keep", value: value === ENDED_SESSION ? null : value };
  },
  set,
  delete: () => ({ next: null, value: null }),
  getAndDelete: (stored, now) => {
    const value = liveValue(stored, now);
    return { next: value === null ? "keep" : null, value };
  },
  writeSession: (value, ttlSec) => (stored, now) => {
    const kept = liveValue(stored, now);
    return {
      next: kept === ENDED_SESSION ? "keep" : expiring(withNewestUser(kept, value), now, ttlSec),
      value: null,
    };
  },
  endSession: set(ENDED_SESSION, ENDED_SESSION_KEPT_SECONDS),
  mergeSessionIndex: (incoming) => (stored, now) => {
    const merged = mergeSessionIndex(liveValue(stored, now), incoming, now);
    return { next: expiring(merged.value, now, merged.ttlSeconds), value: null };
  },
  incrementWindow: (windowSec) => (stored, now) => {
    const counted = liveValue(stored, now) ?? "0";
    if (!COUNT.test(counted)) throw new Error(`計数でない値が入っている: ${counted}`);
    const count = Number(counted) + 1;
    return { next: expiring(String(count), now, windowSec), value: String(count) };
  },
};
