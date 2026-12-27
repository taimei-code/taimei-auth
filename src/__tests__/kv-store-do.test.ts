import { describe, expect, mock, test } from "bun:test";
import { durableObjectBackend } from "../ttl-store";
import { ownKey } from "../ttl-key";
import { expectSameAnswersAsInMemory } from "./ttl-store-answers";
import {
  describeFrozenClockTtlStoreRules,
  elapseFrozenClock,
  freezeClockInEachTest,
} from "./ttl-store-rules";

class FakeDurableObject {
  constructor(
    readonly ctx: unknown,
    readonly env: unknown,
  ) {}
}

await mock.module("cloudflare:workers", () => ({ DurableObject: FakeDurableObject }));

const { KvStore } = await import("../kv-store.do");

type Entry = { value: string; expiresAt: number | null };

const fakeObjectState = () => {
  const entries = new Map<string, Entry>();
  const alarm: { at: number | null } = { at: null };
  const storage = {
    get: async (key: string) => entries.get(key),
    put: async (key: string, entry: Entry) => {
      entries.set(key, entry);
    },
    deleteAll: async () => {
      entries.clear();
      alarm.at = null;
    },
    setAlarm: async (at: number) => {
      alarm.at = at;
    },
    deleteAlarm: async () => {
      alarm.at = null;
    },
  };
  return { entries, alarm, ctx: { storage } };
};

const newObject = () => {
  const { entries, alarm, ctx } = fakeObjectState();
  const object: unknown = Reflect.construct(KvStore, [ctx, {}]);
  if (!(object instanceof KvStore)) throw new Error("KvStore を組み立てられない");
  const ringAlarm = () => {
    alarm.at = null;
    return object.alarm();
  };
  return { entries, alarm, object, ringAlarm };
};

const fakeNamespace = () => {
  const objects = new Map<string, ReturnType<typeof newObject>>();
  return {
    getByName: (name: string) => {
      const opened = objects.get(name) ?? newObject();
      objects.set(name, opened);
      return opened.object;
    },
    ringEveryAlarm: async () => {
      for (const { ringAlarm } of objects.values()) await ringAlarm();
    },
  };
};

describeFrozenClockTtlStoreRules(
  "KvStore の Durable Object (偽の storage。input gate の原子性は e2e と QA で観測する)",
  () => durableObjectBackend(fakeNamespace()),
);

test("Durable Object の TTL store は、どの操作をどの順に重ね、alarm がいつ鳴っても、in-memory と同じ答えを返す", async () => {
  await expectSameAnswersAsInMemory({
    runs: 2000,
    open: () => {
      const namespace = fakeNamespace();
      return {
        backend: durableObjectBackend(namespace),
        afterElapsing: namespace.ringEveryAlarm,
      };
    },
  });
});

const namespaceWith = (behaviour: (name: string) => object) => {
  const unused = () => Promise.reject(new Error("この試験では呼ばない"));
  return {
    getByName: (name: string) => ({
      get: unused,
      set: unused,
      delete: unused,
      getAndDelete: unused,
      incrementWindow: unused,
      writeSession: unused,
      endSession: unused,
      mergeSessionIndex: unused,
      ...behaviour(name),
    }),
  };
};

test("Durable Object の TTL store の ping は Durable Object の get を呼び、その失敗をそのまま返す (呼ばずに成功すると /health が store の障害を見逃す)", async () => {
  const down = new Error("durable object down");
  const namespace = namespaceWith(() => ({ get: () => Promise.reject(down) }));

  await expect(durableObjectBackend(namespace).ping()).rejects.toBe(down);
});

test("Durable Object の TTL store は、session の一覧の合わせ込みを key の名前の Durable Object の 1 つの呼び出しに任せる (読んで書くのを分けない)", async () => {
  const calls: unknown[][] = [];
  const namespace = namespaceWith((name) => ({
    mergeSessionIndex: async (value: string) => void calls.push([name, value]),
  }));

  await durableObjectBackend(namespace).mergeSessionIndex(ownKey("health", "session-index"), "[]");

  expect(calls).toEqual([["health:session-index", "[]"]]);
});

describe("KvStore の alarm (偽の storage では試験が鳴らす。workerd が鳴らすことは e2e と QA で観測する)", () => {
  freezeClockInEachTest();

  const inSeconds = (seconds: number) => Date.now() + seconds * 1000;

  test("set・incrementWindow・mergeSessionIndex・endSession は、書いた期限に alarm を掛ける", async () => {
    const set = newObject();
    const counted = newObject();
    const merged = newObject();
    const ended = newObject();

    await set.object.set("v", 60);
    await counted.object.incrementWindow(120, "lastAttempt");
    await merged.object.mergeSessionIndex(
      JSON.stringify([{ token: "s0", expiresAt: inSeconds(300) }]),
    );

    await ended.object.endSession();

    expect(set.alarm.at).toBe(inSeconds(60));
    expect(counted.alarm.at).toBe(inSeconds(120));
    expect(merged.alarm.at).toBe(inSeconds(300));
    expect(ended.alarm.at).toBe(inSeconds(600));
  });

  test("期限の切れた値は alarm の前でも読めず、読むだけでは storage から消さない", async () => {
    const { object, entries } = newObject();
    await object.set("v", 60);

    await elapseFrozenClock(60);

    expect(await object.get()).toBeNull();
    expect(entries.size).toBe(1);
  });

  test("期限に鳴った alarm は、entry を消す", async () => {
    const { object, entries, ringAlarm } = newObject();
    await object.set("v", 60);
    await elapseFrozenClock(60);

    await ringAlarm();

    expect(entries.size).toBe(0);
  });

  test("期限より前に鳴った alarm は、entry を残して期限へ掛け直す", async () => {
    const { object, entries, alarm, ringAlarm } = newObject();
    await object.set("v", 60);
    const expiresAt = inSeconds(60);
    await elapseFrozenClock(30);

    await ringAlarm();

    expect(entries.size).toBe(1);
    expect(alarm.at).toBe(expiresAt);
  });

  test("TTL を省いて置き直すと alarm を外し、遅れて鳴った alarm でも値は残る", async () => {
    const { object, alarm, ringAlarm } = newObject();
    await object.set("first", 60);

    await object.set("second");
    expect(alarm.at).toBeNull();
    await elapseFrozenClock(61);
    await ringAlarm();

    expect(await object.get()).toBe("second");
    expect(alarm.at).toBeNull();
  });
});
