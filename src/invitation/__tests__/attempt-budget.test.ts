import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { expectFailure, setEnv } from "../../__tests__/live-runner";
import { recordSentry } from "../../__tests__/sentry-recorder";
import { failingTtlStoreLayer } from "../../__tests__/test-layers";
import { testKvStore, testTtlStoreLayer } from "../../__tests__/test-ttl-store";
import { RateLimited } from "../../failures";
import { spendInvitationAttempt } from "../attempt-budget";

const COMPANY = "invitation-rate-limit-test";
const BUCKETS = `invitation_rate:${COMPANY}:`;

const spend = (ttlStore = testTtlStoreLayer) =>
  Effect.runPromise(Effect.provide(spendInvitationAttempt(COMPANY), ttlStore));
const rejection = () =>
  Effect.runPromise(
    Effect.provide(Effect.flip(spendInvitationAttempt(COMPANY)), testTtlStoreLayer),
  );

describe("spendInvitationAttempt", () => {
  const { exceptions: captured } = recordSentry();
  const clear = () => {
    for (const key of testKvStore.keys(BUCKETS)) testKvStore.delete(key);
  };
  beforeEach(clear);
  afterAll(clear);

  test("計数できない時は通し、Sentry に component 付きで 1 回記録する", async () => {
    const before = captured.length;
    expect(await spend(failingTtlStoreLayer)).toBeUndefined();
    expect(captured.slice(before).map((c) => c[1]?.tags?.component)).toEqual([
      "invitation-rate-limit",
    ]);
  });

  test("事業所と時の組の key 1 つに 1 時間以内の期限で数え、50 回目は通して 51 回目は拒む", async () => {
    const hour = new Date().toISOString().slice(0, 13);
    await spend();
    const [bucket] = testKvStore.keys(BUCKETS);
    if (!bucket) throw new Error("数える key が無い");
    expect(testKvStore.keys(BUCKETS).map(String)).toEqual([`${BUCKETS}${hour}`]);
    expect(testKvStore.ttl(bucket)).toBeGreaterThanOrEqual(1);
    expect(testKvStore.ttl(bucket)).toBeLessThanOrEqual(3600);

    testKvStore.set(bucket, "49", 3600);
    expect(await spend()).toBeUndefined();
    expectFailure(await rejection(), RateLimited);
  });

  test("INVITATION_HOURLY_LIMIT_PER_COMPANY が 2 なら、同じ事業所の 3 回目は RateLimited になる", async () => {
    using _env = setEnv({ INVITATION_HOURLY_LIMIT_PER_COMPANY: "2" });
    await spend();
    expect(await spend()).toBeUndefined();
    expectFailure(await rejection(), RateLimited);
  });
});
