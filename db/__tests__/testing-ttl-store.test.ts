import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { db } from "../client";
import { mergeSessionIndex } from "../../src/session-index";
import {
  describeTtlStoreRules,
  tokensIn,
  TTL_RULE_KEY_PREFIX,
  type TtlStoreUnderRule,
} from "../../src/__tests__/ttl-store-rules";
import { postgresTtlStore } from "../testing/ttl-store";
import { requireLocalDatabase } from "../testing/local-database";
import { prepareNonProductionTables } from "../testing/non-production-tables";

const P = "ttl-store-test-";
const database = requireLocalDatabase(process.env.DATABASE_URL);

const openStore = () => postgresTtlStore(database, mergeSessionIndex);

beforeAll(() => prepareNonProductionTables(database));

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
    WHERE key LIKE ${`${P}%`} OR key LIKE ${`${TTL_RULE_KEY_PREFIX}%`}`);
});

const bringExpiryCloser = async (seconds: number) => {
  await db.execute(sql`
    UPDATE testing_ttl_store
    SET expires_at = expires_at - make_interval(secs => ${seconds}::double precision)
    WHERE key LIKE ${`${TTL_RULE_KEY_PREFIX}%`}`);
};

const openUnderRule = async (): Promise<TtlStoreUnderRule> => ({
  backend: await openStore(),
  elapse: bringExpiryCloser,
});

describeTtlStoreRules(
  "Postgres (試験用の entry。DB の時計は進められないので、期限を手前へずらして時間を進める)",
  openUnderRule,
);

describe("試験用の entry の TTL store は、container を作り直しても値を残すよう auth の DB に置く", () => {
  test("期限なしで置いた値は、作り直した store (再起動の代わり) でも読める", async () => {
    await (await openStore()).set(`${P}session`, "value");

    expect(await (await openStore()).get(`${P}session`)).toBe("value");
  });

  test("store を作ると、期限の切れた行を消し、期限の内側と期限なしの行は残す", async () => {
    const store = await openStore();
    await store.set(`${P}a-expired`, "value", 60);
    await store.set(`${P}b-live`, "value", 60);
    await store.set(`${P}c-forever`, "value");
    await expire(`${P}a-expired`);

    await openStore();

    expect(await storedKeys()).toEqual([`${P}b-live`, `${P}c-forever`]);
  });

  test("ping は DB に届けば成功する", async () => {
    expect(await (await openStore()).ping()).toBeUndefined();
  });

  test("利用者ごとの session の一覧への 2 つの書き込みを合わせると、両方の session を残す", async () => {
    const store = await openStore();
    const later = (seconds: number) => Date.now() + seconds * 1000;
    const listKey = `${P}active-sessions`;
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
