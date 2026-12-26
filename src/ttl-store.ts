import type { KvStore } from "./kv-store.do";
import type { MemoryKvStore } from "./kv-store.memory";
import { HEALTH_PING_KEY, type SessionTokenKey, type StoredKey, type TtlKey } from "./ttl-key";
import { type Change, ttlRules, type WindowFrom } from "./ttl-rules";

export type RateWindowResult = { count: number };

export function toRateWindowResult(count: number): RateWindowResult {
  if (!Number.isFinite(count) || count < 1) {
    throw new Error(`incrementRateWindow: 応答が契約に外れる (count=${count})`);
  }
  return { count };
}

export type TtlStoreBackend = {
  get(key: StoredKey): Promise<string | null>;
  set(key: TtlKey, value: string, ttl?: number): Promise<void>;
  delete(key: TtlKey): Promise<void>;
  getAndDelete(key: TtlKey): Promise<string | null>;
  writeSession(key: SessionTokenKey, value: string, ttl?: number): Promise<void>;
  endSession(key: SessionTokenKey): Promise<void>;
  mergeSessionIndex(key: TtlKey, value: string): Promise<void>;
  incrementRateWindow(
    key: TtlKey,
    windowSec: number,
    windowFrom: WindowFrom,
  ): Promise<RateWindowResult>;
  ping(): Promise<void>;
};

export type KvStoreNamespace = DurableObjectNamespace<KvStore>;

type KvStoreStub = Pick<
  KvStore,
  | "get"
  | "set"
  | "delete"
  | "getAndDelete"
  | "writeSession"
  | "endSession"
  | "mergeSessionIndex"
  | "incrementWindow"
>;

export function durableObjectBackend(ns: {
  getByName(name: string): KvStoreStub;
}): TtlStoreBackend {
  if (!ns)
    throw new Error(
      "durableObjectBackend: Workers では KV_STORE binding が必須 (in-memory へは落とさない)",
    );
  const stub = (key: StoredKey) => ns.getByName(key);
  return {
    get: (key) => stub(key).get(),
    set: (key, value, ttl) => stub(key).set(value, ttl),
    delete: (key) => stub(key).delete(),
    getAndDelete: (key) => stub(key).getAndDelete(),
    writeSession: (key, value, ttl) => stub(key).writeSession(value, ttl),
    endSession: (key) => stub(key).endSession(),
    mergeSessionIndex: (key, value) => stub(key).mergeSessionIndex(value),
    incrementRateWindow: async (key, windowSec, windowFrom) =>
      toRateWindowResult(await stub(key).incrementWindow(windowSec, windowFrom)),
    ping: async () => {
      await stub(HEALTH_PING_KEY).get();
    },
  };
}

export function atomicBackend(
  transact: (key: StoredKey, change: Change) => Promise<string | null>,
  ping: () => Promise<void>,
): TtlStoreBackend {
  return {
    get: (key) => transact(key, ttlRules.get),
    set: async (key, value, ttl) => {
      await transact(key, ttlRules.set(value, ttl));
    },
    delete: async (key) => {
      await transact(key, ttlRules.delete);
    },
    getAndDelete: (key) => transact(key, ttlRules.getAndDelete),
    writeSession: async (key, value, ttl) => {
      await transact(key, ttlRules.writeSession(value, ttl));
    },
    endSession: async (key) => {
      await transact(key, ttlRules.endSession);
    },
    mergeSessionIndex: async (key, value) => {
      await transact(key, ttlRules.mergeSessionIndex(value));
    },
    incrementRateWindow: async (key, windowSec, windowFrom) =>
      toRateWindowResult(
        Number(await transact(key, ttlRules.incrementWindow(windowSec, windowFrom))),
      ),
    ping,
  };
}

export function memoryBackend(store: MemoryKvStore): TtlStoreBackend {
  return atomicBackend(
    async (key, change) => store.transact(key, change),
    async () => {},
  );
}
