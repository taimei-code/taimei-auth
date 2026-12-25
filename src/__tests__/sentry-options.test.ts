import { expect, test } from "bun:test";
import { sentryOptions } from "../sentry-options";
import { setEnv } from "./live-runner";

const secretsStore = { get: async () => "unused" };
const RESOLVED = "https://public@example.com/4";
const PLAIN_SECRET = "https://public@example.com/5";

test.each([
  [
    "env が Secrets Store の binding でも、それを DSN に渡さず、解いた後の文字列",
    RESOLVED,
    secretsStore,
    RESOLVED,
  ],
  [
    "DSN を解く前の isolate (Worker と別の isolate の Durable Object など) では渡さず (Sentry は送らない)",
    undefined,
    secretsStore,
    undefined,
  ],
  [
    "env が文字列 (wrangler secret put の secret) なら、secret を解かない Durable Object の isolate でもその値",
    undefined,
    PLAIN_SECRET,
    PLAIN_SECRET,
  ],
])("Sentry の DSN は、%s", (_, resolved, binding, dsn) => {
  using _env = setEnv({ SENTRY_DSN: resolved });

  expect(sentryOptions({ SENTRY_DSN: binding }).dsn).toBe(dsn);
});
