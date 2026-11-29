export const MFA_CHALLENGE_SWITCH_ENV = "MFA_CHALLENGE_ENABLED";

export type MfaChallengeSwitch =
  | { readonly _tag: "Enforced" }
  | { readonly _tag: "Stopped" }
  | { readonly _tag: "Unreadable" };

const ENFORCED: MfaChallengeSwitch = { _tag: "Enforced" };
const STOPPED: MfaChallengeSwitch = { _tag: "Stopped" };
const UNREADABLE: MfaChallengeSwitch = { _tag: "Unreadable" };

export function parseMfaChallengeSwitch(raw: string | undefined): MfaChallengeSwitch {
  if (raw === undefined || raw === "" || raw === "true") return ENFORCED;
  return raw === "false" ? STOPPED : UNREADABLE;
}

export function mfaChallengeSwitchFromEnv(): MfaChallengeSwitch {
  return parseMfaChallengeSwitch(process.env[MFA_CHALLENGE_SWITCH_ENV]);
}
