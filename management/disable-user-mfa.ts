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
  const done = (body: Record<string, unknown>): DisableUserMfaReport => ({
    stream: "stdout",
    exitCode: 0,
    body: { userId, ...body },
  });
  const unchanged = () => done({ changed: false, reason: "mfa_not_enabled" });
  return Match.valueTags(result, {
    UserNotFound: (): DisableUserMfaReport => ({
      stream: "stderr",
      exitCode: 1,
      body: { userId, error: "not_found" },
    }),
    NotRegistered: unchanged,
    UnverifiedCleared: unchanged,
    AlreadyDisabled: unchanged,
    Disabled: ({ notified }) => done({ changed: true, notified }),
  });
}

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
