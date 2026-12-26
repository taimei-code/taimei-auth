import { Effect } from "effect";
import { MemoryKvStore } from "../kv-store.memory";
import { memoryBackend } from "../ttl-store";
import { betterAuthKey, isSessionTokenKey, type SessionTokenKey, type StoredKey } from "../ttl-key";
import { ttlStoreLayer } from "../ttl-store-service";

export const betterAuthKeyOf = (key: string): StoredKey => {
  const parsed = betterAuthKey(key);
  if (parsed === null) throw new Error(`better-auth の key の形でない: ${key}`);
  return parsed;
};

export const sessionTokenKeyOf = (token: string): SessionTokenKey => {
  const parsed = betterAuthKeyOf(token);
  if (!isSessionTokenKey(parsed)) throw new Error(`session token の形でない: ${token}`);
  return parsed;
};

export const testKvStore = new MemoryKvStore();
export const testTtlStore = memoryBackend(testKvStore);
export const testTtlStoreLayer = ttlStoreLayer(testTtlStore);

export const storedSessionOf = (userId: string, token: string) =>
  Effect.sync(() => ({
    session: testKvStore.get(betterAuthKeyOf(token)) !== null,
    index: testKvStore.get(betterAuthKeyOf(`active-sessions-${userId}`)) !== null,
  }));

export const storedSessionsOf = (sessions: readonly { userId: string; token: string }[]) =>
  Effect.forEach(sessions, ({ userId, token }) => storedSessionOf(userId, token));

const storeDown = () => Promise.reject(new Error("ttl store down"));

export const ttlStoreWithoutCounting = ttlStoreLayer({
  ...testTtlStore,
  incrementRateWindow: storeDown,
});

export const ttlStoreWithoutChallengeLookup = ttlStoreLayer({
  ...testTtlStore,
  getAndDelete: storeDown,
});

export const ttlValuesHolding = (value: string): number =>
  testKvStore.keys("").filter((key) => testKvStore.get(key) === value).length;
