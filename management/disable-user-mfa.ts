import { Match } from "effect";
import { bootInMemory } from "../src/boot";
import { type ForceDisableResult, forceDisableMfa } from "../src/mfa/totp/disable-mfa";

type DisableUserMfaReport = {
  stream: "stdout" | "stderr";
  exitCode: 0 | 1;
  body: Record<string, unknown>;
};

export function toDisableUserMfaReport(
  userId: string,
  result: ForceDisableResult,
): DisableUserMfaReport {
  return Match.valueTags(result, {
    UserNotFound: () => ({
      stream: "stderr" as const,
      exitCode: 1 as const,
      body: { userId, error: "not_found" },
    }),
    NotRegistered: () => unchanged(userId),
    UnverifiedCleared: () => unchanged(userId),
    AlreadyDisabled: () => unchanged(userId),
    Disabled: ({ notified }) => ({
      stream: "stdout" as const,
      exitCode: 0 as const,
      body: { userId, changed: true, notified },
    }),
  });
}

const unchanged = (userId: string): DisableUserMfaReport => ({
  stream: "stdout",
  exitCode: 0,
  body: { userId, changed: false, reason: "mfa_not_enabled" },
});

if (import.meta.main) {
  const userId = process.argv[2];
  if (!userId) {
    console.error("usage: bun run management/disable-user-mfa.ts <userId>");
    process.exit(1);
  }

  const runtime = bootInMemory();
  const report = toDisableUserMfaReport(userId, await runtime.runPromise(forceDisableMfa(userId)));
  const json = JSON.stringify(report.body, null, 2);
  if (report.stream === "stdout") console.log(json);
  else console.error(json);
  process.exit(report.exitCode);
}
