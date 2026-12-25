import { expect, test } from "bun:test";
import { type MfaChallengeSwitch, parseMfaChallengeSwitch } from "../kill-switch";

const VALUES: ReadonlyArray<
  readonly [MfaChallengeSwitch["_tag"], ReadonlyArray<string | undefined>]
> = [
  ["Enforced", [undefined, "", "true"]],
  ["Stopped", ["false"]],
  [
    "Unreadable",
    ["0", "off", "no", "FALSE", "False", " false", "false ", "false\n", "TRUE", "1", "on", "fasle"],
  ],
];

const CASES = VALUES.flatMap(([state, raws]) =>
  raws.map((raw) => ({ raw, shown: JSON.stringify(raw) ?? "(未設定)", state })),
);

test.each(CASES)("MFA_CHALLENGE_ENABLED が $shown なら $state と読む", ({ raw, state }) => {
  expect(parseMfaChallengeSwitch(raw)).toEqual({ _tag: state });
});
