import { describe, expect, test } from "bun:test";
import { grepFiles } from "../../__tests__/source-scan";

describe("/health probe の封じ込め (静的 tripwire)", () => {
  test.each([
    [
      "TtlStore.ping は retry しない attemptOnce で呼ぶ",
      "\\bping: \\(\\) => attemptOnce\\(",
      "src/ttl-store-service.ts",
    ],
    ["handlers/health.ts は runRoute で走らせる", "runRoute\\(", "src/handlers/health.ts"],
  ])("%s", (_, pattern, file) => {
    expect(grepFiles(pattern, file)).toHaveLength(1);
  });
});
