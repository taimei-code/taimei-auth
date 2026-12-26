import { describe, expect, spyOn, test } from "bun:test";
import { Layer, ManagedRuntime, Schema } from "effect";
import { TestClock } from "effect/testing";
import { auth } from "../auth";
import { TtlStoreError } from "../errors";
import { MemoryKvStore } from "../kv-store.memory";
import { SessionIndexJson } from "../session-index";
import { memoryBackend, type TtlStoreBackend } from "../ttl-store";
import { betterAuthStorage } from "../ttl-store-better-auth";
import { ttlStoreLayer } from "../ttl-store-service";
import { betterAuthKeyOf } from "./test-ttl-store";

const SESSION_TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz012345";

const runtimeOver = (backend: TtlStoreBackend) =>
  ManagedRuntime.make(Layer.merge(ttlStoreLayer(backend), TestClock.layer()));

const storageOver = (backend: TtlStoreBackend) =>
  betterAuthStorage(ManagedRuntime.make(ttlStoreLayer(backend)));

const watchedStorage = () => {
  const backend = memoryBackend(new MemoryKvStore());
  const spies = {
    get: spyOn(backend, "get"),
    set: spyOn(backend, "set"),
    delete: spyOn(backend, "delete"),
    getAndDelete: spyOn(backend, "getAndDelete"),
    writeSession: spyOn(backend, "writeSession"),
    endSession: spyOn(backend, "endSession"),
    mergeSessionIndex: spyOn(backend, "mergeSessionIndex"),
    incrementRateWindow: spyOn(backend, "incrementRateWindow"),
  };
  const touched = () =>
    Object.entries(spies).flatMap(([method, spy]) => spy.mock.calls.map(() => method));
  return { storage: storageOver(backend), touched };
};

const rejectionOf = (call: unknown) =>
  Promise.resolve(call).then(
    () => null,
    (error: unknown) => error,
  );

describe("better-auth の TTL store の入口", () => {
  test("better-auth が知らない形の key への書き込みは、backend に触れずに拒む", async () => {
    const { storage, touched } = watchedStorage();

    await expect(storage.set("rate-limit:x", "1")).rejects.toThrow();
    expect(touched()).toEqual([]);
  });

  test("better-auth の rate limit は使わないので、increment は backend に触れずに拒む", async () => {
    const { storage, touched } = watchedStorage();

    expect(await rejectionOf(storage.increment(SESSION_TOKEN, 60))).not.toBeNull();
    expect(touched()).toEqual([]);
  });

  test("利用者が送った値が知らない形の key になる読み取りと削除は、backend に触れずに「無い」と答える (revoke-session は body の token で session を探す)", async () => {
    const { storage, touched } = watchedStorage();

    expect(await storage.get("rate-limit:x")).toBeNull();
    expect(await storage.getAndDelete?.("rate-limit:x")).toBeNull();
    expect(await storage.delete("rate-limit:x")).toBeUndefined();
    expect(touched()).toEqual([]);
  });

  test("session token の key への書き込みと削除だけが、失効の印を見る操作になる", async () => {
    const { storage, touched } = watchedStorage();

    await storage.set("verification:abc", "v", 60);
    await storage.delete("verification:abc");
    await storage.set(SESSION_TOKEN, "s", 60);
    await storage.delete(SESSION_TOKEN);

    expect(touched()).toEqual(["set", "delete", "writeSession", "endSession"]);
  });

  test("backend の失敗は TtlStoreError として better-auth に返る", async () => {
    const down = () => Promise.reject(new Error("backend down"));
    const runtime = runtimeOver({ ...memoryBackend(new MemoryKvStore()), get: down });
    const rejected = rejectionOf(betterAuthStorage(runtime).get(SESSION_TOKEN));

    await runtime.runPromise(TestClock.adjust("1 second"));

    expect(await rejected).toBeInstanceOf(TtlStoreError);
  });

  test("backend が応答しない時は、TTL store の timeout で失敗し、better-auth を待たせ続けない", async () => {
    const silent = () => new Promise<string | null>(() => {});
    const runtime = runtimeOver({ ...memoryBackend(new MemoryKvStore()), getAndDelete: silent });
    const rejected = rejectionOf(betterAuthStorage(runtime).getAndDelete?.("verification:abc"));

    await runtime.runPromise(TestClock.adjust("2 seconds"));

    expect(await rejected).toBeInstanceOf(TtlStoreError);
  });

  test("利用者ごとの session の一覧は、同じ一覧を読んだ 2 つの作成が順に書いても、両方の session を残す", async () => {
    const store = new MemoryKvStore();
    const storage = storageOver(memoryBackend(store));
    const listKey = "active-sessions-user-1";
    const listOf = (...sessions: (readonly [token: string, seconds: number])[]) =>
      JSON.stringify(
        sessions.map(([token, seconds]) => ({ token, expiresAt: Date.now() + seconds * 1000 })),
      );
    await storage.set(listKey, listOf(["s0", 60]), 60);

    await storage.set(listKey, listOf(["s0", 60], ["s1", 120]), 120);
    await storage.set(listKey, listOf(["s0", 60], ["s2", 90]), 90);

    const stored = Schema.decodeUnknownSync(SessionIndexJson)(store.get(betterAuthKeyOf(listKey)));
    expect(stored.map(({ token }) => token).sort()).toEqual(["s0", "s1", "s2"]);
  });

  test("利用者ごとの session の一覧の削除は backend に届けず、期限に任せる (残りが無いと読んでから消すまでに足された session を落とさない)", async () => {
    const { storage, touched } = watchedStorage();

    await storage.delete("active-sessions-user-1");

    expect(touched()).toEqual([]);
  });

  test("better-auth に渡す TTL store は getAndDelete を持つ (無いと better-auth は get と delete に分けて消費し、確認用の値を 2 回使われ得る)", () => {
    expect(typeof auth.options.secondaryStorage?.getAndDelete).toBe("function");
  });
});
