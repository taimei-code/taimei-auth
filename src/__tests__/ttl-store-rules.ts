import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { Schema } from "effect";
import { SessionIndexJson } from "../session-index";
import { ownKey } from "../ttl-key";
import { sessionTokenKeyOf } from "./test-ttl-store";
import type { TtlStoreBackend } from "../ttl-store";

export const TTL_RULE_KEY_PREFIX = ownKey("health", "ttl-rule-");

const k = (subject: string) => ownKey("health", `ttl-rule-${subject}`);

export type TtlStoreUnderRule = {
  readonly backend: TtlStoreBackend;
  readonly elapse: (seconds: number) => Promise<void>;
};

export const SESSION_RULE_KEY_PREFIX = "ttlrule";
const newSessionKey = () =>
  sessionTokenKeyOf(
    `${SESSION_RULE_KEY_PREFIX}${crypto.randomUUID().replaceAll("-", "")}`.slice(0, 32),
  );

const TEN_YEARS = 10 * 365 * 24 * 60 * 60;

const sessionsLivingFor = (...sessions: readonly (readonly [token: string, seconds: number])[]) =>
  JSON.stringify(
    sessions.map(([token, seconds]) => ({ token, expiresAt: Date.now() + seconds * 1000 })),
  );

const decodeSessions = Schema.decodeUnknownSync(SessionIndexJson);

export const tokensIn = (stored: string | null) =>
  decodeSessions(stored ?? "[]")
    .map(({ token }) => token)
    .sort();

export const describeTtlStoreRules = (adapter: string, open: () => Promise<TtlStoreUnderRule>) => {
  const rule = (title: string, body: (store: TtlStoreUnderRule) => Promise<void>) =>
    test(title, async () => body(await open()));

  describe(`TTL store の規則: ${adapter}`, () => {
    rule("置いた値は key ごとに読め、置いていない key は null", async ({ backend }) => {
      await backend.set(k("a"), "1", 60);
      await backend.set(k("b"), "2", 60);

      expect(await backend.get(k("a"))).toBe("1");
      expect(await backend.get(k("b"))).toBe("2");
      expect(await backend.get(k("missing"))).toBeNull();
    });

    rule("delete した key は null になり、ほかの key は残る", async ({ backend }) => {
      await backend.set(k("deleted"), "1");
      await backend.set(k("kept"), "2");

      await backend.delete(k("deleted"));

      expect(await backend.get(k("deleted"))).toBeNull();
      expect(await backend.get(k("kept"))).toBe("2");
    });

    rule(
      "終えた session には、遅れて届いた書き込みも、まだ書いていなかった session の書き込みも残らない",
      async ({ backend, elapse }) => {
        const written = newSessionKey();
        const neverWritten = newSessionKey();
        await backend.writeSession(written, "{}", 3600);
        expect(await backend.get(written)).toBe("{}");

        for (const key of [written, neverWritten]) {
          await backend.endSession(key);
          await elapse(9 * 60);
          await backend.writeSession(key, "{}", 3600);
          expect(await backend.get(key)).toBeNull();
        }
      },
    );

    rule(
      "session の写しは、古い版の user が後から届いても新しい user を残し、session の項目は届いたものにする",
      async ({ backend }) => {
        const key = newSessionKey();
        const copy = (expiresAt: string, revision: number, name: string) =>
          JSON.stringify({ session: { expiresAt }, user: { id: "u1", name, revision } });

        await backend.writeSession(key, copy("first", 1, "前の名前"), 3600);
        await backend.writeSession(key, copy("second", 3, "新しい名前"), 3600);
        await backend.writeSession(key, copy("third", 2, "間の名前"), 3600);
        expect(await backend.get(key)).toBe(copy("third", 3, "新しい名前"));

        await backend.writeSession(key, copy("fourth", 3, "同じ版"), 3600);
        expect(await backend.get(key)).toBe(copy("fourth", 3, "同じ版"));
      },
    );

    rule(
      "session の写しは、更新の古い session が後から届いても、新しい session の項目と期限を残し、user は新しい版にする",
      async ({ backend, elapse }) => {
        const key = newSessionKey();
        const copy = (updatedAt: string, revision: number) =>
          JSON.stringify({ session: { updatedAt }, user: { id: "u1", revision } });
        const before = "2026-09-19T00:00:00.000Z";
        const refreshed = "2026-09-20T00:00:00.000Z";

        await backend.writeSession(key, copy(refreshed, 1), 600);
        await backend.writeSession(key, copy(before, 2), 60);
        expect(await backend.get(key)).toBe(copy(refreshed, 2));

        await elapse(590);
        expect(await backend.get(key)).toBe(copy(refreshed, 2));
        await elapse(20);
        expect(await backend.get(key)).toBeNull();
      },
    );

    rule("TTL の内側では値を読め、TTL を過ぎると null", async ({ backend, elapse }) => {
      await backend.set(k("ttl"), "v", 60);

      await elapse(50);
      expect(await backend.get(k("ttl"))).toBe("v");

      await elapse(10);
      expect(await backend.get(k("ttl"))).toBeNull();
    });

    test.each([0, -1])("TTL %p の値は、置いた時点で期限切れ", async (ttlSec) => {
      const { backend } = await open();
      await backend.set(k("born-expired"), "v", ttlSec);

      expect(await backend.get(k("born-expired"))).toBeNull();
      expect(await backend.getAndDelete(k("born-expired"))).toBeNull();
    });

    rule("TTL を省いた値は無期限", async ({ backend, elapse }) => {
      await backend.set(k("forever"), "v");

      await elapse(TEN_YEARS);

      expect(await backend.get(k("forever"))).toBe("v");
    });

    rule("同じ key に置き直すと、値と期限の両方が置き換わる", async ({ backend, elapse }) => {
      await backend.set(k("overwrite"), "first", 60);
      await backend.set(k("overwrite"), "second", 600);
      await elapse(120);
      expect(await backend.get(k("overwrite"))).toBe("second");

      await backend.set(k("overwrite"), "third");
      await elapse(TEN_YEARS);
      expect(await backend.get(k("overwrite"))).toBe("third");

      await backend.set(k("overwrite"), "fourth", 60);
      await elapse(61);
      expect(await backend.get(k("overwrite"))).toBeNull();
    });

    rule("getAndDelete は値を 1 回だけ返し、その後は get も null", async ({ backend }) => {
      await backend.set(k("once"), "token", 60);

      expect(await backend.getAndDelete(k("once"))).toBe("token");
      expect(await backend.getAndDelete(k("once"))).toBeNull();
      expect(await backend.get(k("once"))).toBeNull();
    });

    rule(
      "getAndDelete は、期限の切れた値と置いていない key に null を返す",
      async ({ backend, elapse }) => {
        await backend.set(k("expired-once"), "token", 60);
        await elapse(61);

        expect(await backend.getAndDelete(k("expired-once"))).toBeNull();
        expect(await backend.getAndDelete(k("missing"))).toBeNull();
      },
    );

    rule("試行枠の計数は key ごとに 1 ずつ増える", async ({ backend }) => {
      expect(await backend.incrementRateWindow(k("count-a"), 60, "lastAttempt")).toEqual({
        count: 1,
      });
      expect(await backend.incrementRateWindow(k("count-a"), 60, "lastAttempt")).toEqual({
        count: 2,
      });
      expect(await backend.incrementRateWindow(k("count-b"), 60, "lastAttempt")).toEqual({
        count: 1,
      });
    });

    rule(
      "最後の試行から数える窓は、数えるたびに期限を延ばし、最後に数えてから window が過ぎると 1 から数え直す",
      async ({ backend, elapse }) => {
        expect(await backend.incrementRateWindow(k("window"), 60, "lastAttempt")).toEqual({
          count: 1,
        });
        await elapse(40);
        expect(await backend.incrementRateWindow(k("window"), 60, "lastAttempt")).toEqual({
          count: 2,
        });
        await elapse(40);
        expect(await backend.incrementRateWindow(k("window"), 60, "lastAttempt")).toEqual({
          count: 3,
        });

        await elapse(61);

        expect(await backend.incrementRateWindow(k("window"), 60, "lastAttempt")).toEqual({
          count: 1,
        });
      },
    );

    rule(
      "最初の試行から数える窓は、途中で何度数えても期限を延ばさず、window が過ぎると 1 から数え直す",
      async ({ backend, elapse }) => {
        const attempt = () => backend.incrementRateWindow(k("fixed-window"), 60, "firstAttempt");
        expect(await attempt()).toEqual({ count: 1 });
        await elapse(40);
        expect(await attempt()).toEqual({ count: 2 });

        await elapse(21);

        expect(await attempt()).toEqual({ count: 1 });
      },
    );

    rule("計数でない値の上には数えずに失敗し、値を残す", async ({ backend }) => {
      for (const stored of ["value", "1.5", "-5", "", "0x10", "1e3"]) {
        await backend.set(k("not-a-count"), stored, 60);

        await expect(
          backend.incrementRateWindow(k("not-a-count"), 60, "lastAttempt"),
        ).rejects.toThrow();

        expect(await backend.get(k("not-a-count"))).toBe(stored);
      }
    });

    rule("有限でない TTL の書き込みは失敗し、前の値を残す", async ({ backend }) => {
      await backend.set(k("endless"), "before", 60);

      for (const ttl of [Number.NaN, Number.POSITIVE_INFINITY, 1e306])
        await expect(backend.set(k("endless"), "after", ttl)).rejects.toThrow();

      expect(await backend.get(k("endless"))).toBe("before");
    });

    rule(
      "session の一覧の合わせ込みは、置いてある session と書く session の両方を残す",
      async ({ backend }) => {
        await backend.set(k("list"), sessionsLivingFor(["s0", 60]), 60);

        await backend.mergeSessionIndex(k("list"), sessionsLivingFor(["s1", 120]));

        expect(tokensIn(await backend.get(k("list")))).toEqual(["s0", "s1"]);
      },
    );

    rule(
      "合わせ込んだ一覧の期限は、書いた session より遅く切れる置いてあった session に合う",
      async ({ backend, elapse }) => {
        await backend.set(k("list-ttl"), sessionsLivingFor(["s0", 600]), 600);
        await backend.mergeSessionIndex(k("list-ttl"), sessionsLivingFor(["s1", 30]));

        await elapse(590);
        expect(await backend.get(k("list-ttl"))).not.toBeNull();

        await elapse(20);
        expect(await backend.get(k("list-ttl"))).toBeNull();
      },
    );

    rule(
      "期限の切れた一覧への合わせ込みは、前の session を戻さない",
      async ({ backend, elapse }) => {
        await backend.set(k("expired-list"), sessionsLivingFor(["s0", 3600]), 60);
        await elapse(61);

        await backend.mergeSessionIndex(k("expired-list"), sessionsLivingFor(["s1", 600]));

        expect(tokensIn(await backend.get(k("expired-list")))).toEqual(["s1"]);
      },
    );

    rule("合わせ込んで生きた session が 1 つも残らない一覧は、読めない", async ({ backend }) => {
      await backend.set(k("emptied-list"), sessionsLivingFor(["s0", -1]), 60);

      await backend.mergeSessionIndex(k("emptied-list"), "[]");

      expect(await backend.get(k("emptied-list"))).toBeNull();
    });
  });
};

const FROZEN_AT = new Date("2026-09-20T00:00:00Z");

export const elapseFrozenClock = async (seconds: number) => {
  setSystemTime(new Date(Date.now() + seconds * 1000));
};

export const freezeClockInEachTest = () => {
  beforeEach(() => {
    setSystemTime(FROZEN_AT);
  });
  afterEach(() => {
    setSystemTime();
  });
};

export const describeFrozenClockTtlStoreRules = (adapter: string, open: () => TtlStoreBackend) => {
  describe(`時刻を止めて確かめる: ${adapter}`, () => {
    freezeClockInEachTest();
    describeTtlStoreRules(adapter, async () => ({ backend: open(), elapse: elapseFrozenClock }));

    test("TTL 1 秒の値は、999ms では読め、1000ms で null", async () => {
      const backend = open();
      await backend.set(k("boundary"), "v", 1);

      await elapseFrozenClock(0.999);
      expect(await backend.get(k("boundary"))).toBe("v");

      await elapseFrozenClock(0.001);
      expect(await backend.get(k("boundary"))).toBeNull();
    });
  });
};
