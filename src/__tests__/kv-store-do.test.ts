import { describe, expect, mock, test } from "bun:test";
import { durableObjectBackend } from "../ttl-store";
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
  const objects = new Map<string, InstanceType<typeof KvStore>>();
  return {
    getByName: (name: string) => {
      const object = objects.get(name) ?? newObject().object;
      objects.set(name, object);
      return object;
    },
  };
};

describeFrozenClockTtlStoreRules(
  "KvStore の Durable Object (偽の storage。input gate の原子性は e2e と QA で観測する)",
  () => durableObjectBackend(fakeNamespace()),
);

describe("KvStore の alarm (偽の storage では試験が鳴らす。workerd が鳴らすことは e2e と QA で観測する)", () => {
  freezeClockInEachTest();

  const inSeconds = (seconds: number) => Date.now() + seconds * 1000;

  test("set・incrementWindow・mergeSessionIndex は、書いた期限に alarm を掛ける", async () => {
    const set = newObject();
    const counted = newObject();
    const merged = newObject();

    await set.object.set("v", 60);
    await counted.object.incrementWindow(120);
    await merged.object.mergeSessionIndex(
      JSON.stringify([{ token: "s0", expiresAt: inSeconds(300) }]),
    );

    expect(set.alarm.at).toBe(inSeconds(60));
    expect(counted.alarm.at).toBe(inSeconds(120));
    expect(merged.alarm.at).toBe(inSeconds(300));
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
