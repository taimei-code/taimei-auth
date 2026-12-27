import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { ownKey } from "../../src/ttl-key";
import { atomicBackend } from "../../src/ttl-store";
import {
  describeTtlStoreRules,
  SESSION_RULE_KEY_PREFIX,
  tokensIn,
  TTL_RULE_KEY_PREFIX,
  type TtlStoreUnderRule,
} from "../../src/__tests__/ttl-store-rules";
import { expectSameAnswersAsInMemory } from "../../src/__tests__/ttl-store-answers";
import { postgresTtlStore } from "../testing/ttl-store";
import { requireLocalDatabase } from "../testing/local-database";
import { prepareNonProductionTables } from "../testing/non-production-tables";

const k = (subject: string) => ownKey("health", `ttl-store-test-${subject}`);
const P = k("");
const database = requireLocalDatabase(process.env.DATABASE_URL);

const openStore = () => postgresTtlStore(database, atomicBackend);

beforeAll(() => prepareNonProductionTables(database));

const underRule = sql`(key LIKE ${`${TTL_RULE_KEY_PREFIX}%`} OR key LIKE ${`${SESSION_RULE_KEY_PREFIX}%`})`;

const expire = (key: string) =>
  db.execute(
    sql`UPDATE testing_ttl_store SET expires_at = now() - interval '1 second' WHERE key = ${key}`,
  );

const storedKeys = async () =>
  (
    await db.execute<{ key: string }>(
      sql`SELECT key FROM testing_ttl_store WHERE key LIKE ${`${P}%`} ORDER BY key`,
    )
  ).rows.map((row) => row.key);

afterEach(async () => {
  await db.execute(sql`
    DELETE FROM testing_ttl_store
    WHERE key LIKE ${`${P}%`} OR ${underRule}`);
});

const bringExpiryCloser = async (seconds: number) => {
  await db.execute(sql`
    UPDATE testing_ttl_store
    SET expires_at = expires_at - make_interval(secs => ${seconds}::double precision)
    WHERE ${underRule}`);
};

const openUnderRule = async (): Promise<TtlStoreUnderRule> => ({
  backend: await openStore(),
  elapse: bringExpiryCloser,
});

describeTtlStoreRules(
  "Postgres (試験用の entry。DB の時計は進められないので、期限を手前へずらして時間を進める)",
  openUnderRule,
);

test("Postgres の TTL store は、どの操作をどの順に重ねても、in-memory と同じ答えを返す", async () => {
  const backend = await openStore();

  await expectSameAnswersAsInMemory({ runs: 100, open: () => ({ backend }) });
});

describe("試験用の entry の TTL store は、container を作り直しても値を残すよう auth の DB に置く", () => {
  test("期限なしで置いた値は、作り直した store (再起動の代わり) でも読める", async () => {
    await (await openStore()).set(k("session"), "value");

    expect(await (await openStore()).get(k("session"))).toBe("value");
  });

  test("store を作ると、期限の切れた行を消し、期限の内側と期限なしの行は残す", async () => {
    const store = await openStore();
    await store.set(k("a-expired"), "value", 60);
    await store.set(k("b-live"), "value", 60);
    await store.set(k("c-forever"), "value");
    await expire(k("a-expired"));

    await openStore();

    expect<string[]>(await storedKeys()).toEqual([k("b-live"), k("c-forever")]);
  });

  test("ping は DB に届けば成功する", async () => {
    expect(await (await openStore()).ping()).toBeUndefined();
  });

  test("同時に数えると計数は重ならず、同時に取り出すと値は 1 回だけ返る", async () => {
    const store = await openStore();
    const ten = Array.from({ length: 10 }, (_, i) => i + 1);

    const counted = await Promise.all(
      ten.map(() => store.incrementRateWindow(k("count"), 60, "lastAttempt")),
    );
    await store.set(k("once"), "token", 60);
    const taken = await Promise.all(ten.map(() => store.getAndDelete(k("once"))));

    expect(counted.map(({ count }) => count).sort((a, b) => a - b)).toEqual(ten);
    expect(taken.filter((value) => value !== null)).toEqual(["token"]);
  });

  test("利用者ごとの session の一覧への 2 つの書き込みを合わせると、両方の session を残す", async () => {
    const store = await openStore();
    const later = (seconds: number) => Date.now() + seconds * 1000;
    const listKey = k("active-sessions");
    await store.set(listKey, JSON.stringify([{ token: "s0", expiresAt: later(60) }]), 60);

    await Promise.all([
      store.mergeSessionIndex(
        listKey,
        JSON.stringify([
          { token: "s0", expiresAt: later(60) },
          { token: "s1", expiresAt: later(120) },
        ]),
      ),
      store.mergeSessionIndex(
        listKey,
        JSON.stringify([
          { token: "s0", expiresAt: later(60) },
          { token: "s2", expiresAt: later(90) },
        ]),
      ),
    ]);

    expect(tokensIn(await store.get(listKey))).toEqual(["s0", "s1", "s2"]);
  });
});
