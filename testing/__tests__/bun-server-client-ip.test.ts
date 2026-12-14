import { afterAll, describe, expect, test } from "bun:test";
import { testKvStore, testTtlStore } from "../../src/__tests__/test-ttl-store";
import { ATTEMPT_BUDGETS, attemptBudgetKey } from "../../src/attempt-budget";
import { startBunServer } from "../bun-server";
import { fakeFlagship } from "../feature-flags";

const { server } = startBunServer({
  ttlStore: testTtlStore,
  featureFlags: fakeFlagship().layer,
  proxyTrust: { _tag: "Direct" },
});

const listening = Bun.serve({ hostname: "::", port: 0, fetch: server.fetch });

afterAll(() => listening.stop(true));

const countedFor = (ip: string) =>
  Number(testKvStore.get(attemptBudgetKey(ATTEMPT_BUDGETS.mfaChallengeStatePerIp, ip)) ?? 0);

const countedDeltaFor = async (host: string, expectedKey: string) => {
  const unknownBefore = countedFor("unknown");
  const expectedBefore = countedFor(expectedKey);

  const res = await fetch(`http://${host}:${listening.port}/api/mfa/challenge`, {
    headers: { "x-forwarded-for": "203.0.113.50", "x-taimei-client-ip": "198.51.100.1" },
  });

  return {
    status: res.status,
    counted: [countedFor(expectedKey) - expectedBefore, countedFor("unknown") - unknownBefore],
  };
};

describe("proxy を置かない (Direct) Bun の server は、接続の相手の address を client の IP にする", () => {
  test("IPv6 の loopback から送った要求は、::1 の試行枠で数え、unknown の枠を使わない", async () => {
    expect(await countedDeltaFor("[::1]", "::1")).toEqual({ status: 200, counted: [1, 0] });
  });

  test("IPv4 の loopback から送った要求は、:: で待つ server が報告する ::ffff:127.0.0.1 の試行枠で数え、unknown の枠を使わない", async () => {
    expect(await countedDeltaFor("127.0.0.1", "::ffff:127.0.0.1")).toEqual({
      status: 200,
      counted: [1, 0],
    });
  });
});
