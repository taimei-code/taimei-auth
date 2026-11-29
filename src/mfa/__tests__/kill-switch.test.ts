import { describe, expect, test } from "bun:test";
import { type MfaChallengeSwitch, parseMfaChallengeSwitch } from "../kill-switch";

type KillSwitchCase = {
  name: string;
  raw: string | undefined;
  state: MfaChallengeSwitch["_tag"];
};

const KILL_SWITCH_CASES: KillSwitchCase[] = [
  { name: "未設定 (undefined)", raw: undefined, state: "Enforced" },
  { name: "空文字", raw: "", state: "Enforced" },
  { name: "true", raw: "true", state: "Enforced" },
  { name: "完全一致 false", raw: "false", state: "Stopped" },
  { name: "数値 0", raw: "0", state: "Unreadable" },
  { name: "off", raw: "off", state: "Unreadable" },
  { name: "no", raw: "no", state: "Unreadable" },
  { name: "大文字 FALSE", raw: "FALSE", state: "Unreadable" },
  { name: "先頭大文字 False", raw: "False", state: "Unreadable" },
  { name: "前置空白 ' false'", raw: " false", state: "Unreadable" },
  { name: "後置空白 'false '", raw: "false ", state: "Unreadable" },
  { name: "改行付き 'false\\n'", raw: "false\n", state: "Unreadable" },
  { name: "大文字 TRUE", raw: "TRUE", state: "Unreadable" },
  { name: "1", raw: "1", state: "Unreadable" },
  { name: "on", raw: "on", state: "Unreadable" },
  { name: "綴り違い fasle", raw: "fasle", state: "Unreadable" },
];

describe("parseMfaChallengeSwitch (MFA_CHALLENGE_ENABLED の解釈)", () => {
  test.each(KILL_SWITCH_CASES)("$name → $state", ({ raw, state }: KillSwitchCase) => {
    expect(parseMfaChallengeSwitch(raw)).toEqual({ _tag: state });
  });

  test("止まる状態になる値は 'false' 完全一致のみ", () => {
    const stoppingValues = KILL_SWITCH_CASES.filter(
      (c) => parseMfaChallengeSwitch(c.raw)._tag === "Stopped",
    ).map((c) => c.raw);
    expect(stoppingValues).toEqual(["false"]);
  });

  test("読めない値の状態は値を持たない", () => {
    expect(Object.keys(parseMfaChallengeSwitch("fasle"))).toEqual(["_tag"]);
  });
});
