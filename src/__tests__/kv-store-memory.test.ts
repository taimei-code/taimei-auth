import { describe, expect, test } from "bun:test";
import { MemoryKvStore } from "../kv-store.memory";
import { ownKey } from "../ttl-key";
import { memoryBackend } from "../ttl-store";
import {
  describeFrozenClockTtlStoreRules,
  elapseFrozenClock,
  freezeClockInEachTest,
} from "./ttl-store-rules";

const k = (subject: string) => ownKey("health", subject);

describeFrozenClockTtlStoreRules("MemoryKvStore", () => memoryBackend(new MemoryKvStore()));

test("同じ key に getAndDelete を同時に 2 回呼ぶと、値を返すのは 1 回だけ (DO の adapter は input gate に頼るので、本番の実装は QA-MR-05 で確かめる)", async () => {
  const backend = memoryBackend(new MemoryKvStore());
  await backend.set(k("once"), "value", 60);

  const results = await Promise.all([
    backend.getAndDelete(k("once")),
    backend.getAndDelete(k("once")),
  ]);

  expect(results.filter((value) => value !== null)).toEqual(["value"]);
});

describe("MemoryKvStore の test 用の観測面", () => {
  freezeClockInEachTest();

  test("keys(prefix) は期限切れを除いて prefix 一致を返す", async () => {
    const store = new MemoryKvStore();
    store.set(k("p:a"), "1", 60);
    store.set(k("p:b"), "2", 1);
    store.set(k("q:c"), "3", 60);

    await elapseFrozenClock(1);

    expect(store.keys("health:p:")).toEqual([k("p:a")]);
  });

  test("ttl(key) は残り秒を切り上げて返し、無期限は -1、期限切れと置いていない key は -2", async () => {
    const store = new MemoryKvStore();
    store.set(k("limited"), "v", 2);
    store.set(k("forever"), "v");

    await elapseFrozenClock(1.001);
    expect(store.ttl(k("limited"))).toBe(1);
    expect(store.ttl(k("forever"))).toBe(-1);
    expect(store.ttl(k("missing"))).toBe(-2);

    await elapseFrozenClock(0.999);
    expect(store.ttl(k("limited"))).toBe(-2);
  });
});
