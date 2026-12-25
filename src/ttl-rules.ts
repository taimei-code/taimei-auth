import { mergeSessionIndex } from "./session-index";

export type Entry = { value: string; expiresAt: number | null };
export type Step = { readonly next: Entry | null | "keep"; readonly value: string | null };
export type Change = (stored: Entry | null | undefined, now: number) => Step;

export const liveEntry = (stored: Entry | null | undefined, now: number): Entry | null =>
  stored && (stored.expiresAt === null || stored.expiresAt > now) ? stored : null;

const liveValue = (stored: Entry | null | undefined, now: number) =>
  liveEntry(stored, now)?.value ?? null;

const expiring = (value: string, now: number, ttlSec: number | undefined): Entry => ({
  value,
  expiresAt: ttlSec === undefined ? null : now + ttlSec * 1000,
});

type TtlRules = {
  get: Change;
  set: (value: string, ttlSec: number | undefined) => Change;
  delete: Change;
  getAndDelete: Change;
  mergeSessionIndex: (incoming: string) => Change;
  incrementWindow: (windowSec: number) => Change;
};

export const ttlRules: TtlRules = {
  get: (stored, now) => ({ next: "keep", value: liveValue(stored, now) }),
  set: (value, ttlSec) => (_, now) => ({ next: expiring(value, now, ttlSec), value: null }),
  delete: () => ({ next: null, value: null }),
  getAndDelete: (stored, now) => {
    const value = liveValue(stored, now);
    return { next: value === null ? "keep" : null, value };
  },
  mergeSessionIndex: (incoming) => (stored, now) => {
    const merged = mergeSessionIndex(liveValue(stored, now), incoming, now);
    return { next: expiring(merged.value, now, merged.ttlSeconds), value: null };
  },
  incrementWindow: (windowSec) => (stored, now) => {
    const count = Number(liveValue(stored, now) ?? 0) + 1;
    if (!Number.isFinite(count)) throw new Error(`non-numeric count: ${count}`);
    return { next: expiring(String(count), now, windowSec), value: String(count) };
  },
};
