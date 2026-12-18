import { describe, expect, test } from "bun:test";
import { TOTP_PERIOD_SECONDS } from "../../src/mfa/totp/totp-parameters";
import {
  acceptedForMs,
  SERVER_READS_CLOCK_WITHIN_MS,
  totpStepAt,
  waitBeforeTotpCodeMs,
} from "../totp-step";

const PERIOD_MS = TOTP_PERIOD_SECONDS * 1000;
const STEP_START_MS = 1_765_000_020_000 - (1_765_000_020_000 % PERIOD_MS);
const PREVIOUS_STEP = -1;
const CURRENT_STEP = 0;

const intoStep = (elapsedMs: number) => STEP_START_MS + elapsedMs;

describe("e2e の TOTP の code は、server が時刻を読むまで検証の窓の中に残る時刻に作る", () => {
  test("1 つ前の step の code は、step の残りが server の読む時間より短いと、次の step の始まりまで待つ", () => {
    const lastMsBeforeMargin = PERIOD_MS - SERVER_READS_CLOCK_WITHIN_MS + 1;

    expect(waitBeforeTotpCodeMs(intoStep(lastMsBeforeMargin), PREVIOUS_STEP)).toBe(
      SERVER_READS_CLOCK_WITHIN_MS - 1,
    );
    expect(waitBeforeTotpCodeMs(intoStep(PERIOD_MS - 1), PREVIOUS_STEP)).toBe(1);
  });

  test("1 つ前の step の code は、step の残りが server の読む時間ちょうど以上なら待たない", () => {
    const marginLeft = PERIOD_MS - SERVER_READS_CLOCK_WITHIN_MS;

    expect(waitBeforeTotpCodeMs(intoStep(marginLeft), PREVIOUS_STEP)).toBe(0);
    expect(waitBeforeTotpCodeMs(intoStep(0), PREVIOUS_STEP)).toBe(0);
  });

  test("今の step の code は、step の終わりの直前でも次の step まで受け付けられるので待たない", () => {
    expect(waitBeforeTotpCodeMs(intoStep(PERIOD_MS - 1), CURRENT_STEP)).toBe(0);
  });

  test("待った後に作る code は、どの時刻から始めても server の読む時間だけ窓の中に残る", () => {
    for (const offset of [PREVIOUS_STEP, CURRENT_STEP]) {
      for (let elapsedMs = 0; elapsedMs < PERIOD_MS; elapsedMs += 250) {
        const madeAt = intoStep(elapsedMs) + waitBeforeTotpCodeMs(intoStep(elapsedMs), offset);

        expect(acceptedForMs(madeAt, offset)).toBeGreaterThanOrEqual(SERVER_READS_CLOCK_WITHIN_MS);
      }
    }
  });

  test("待った先は次の step になる", () => {
    const madeAt =
      intoStep(PERIOD_MS - 1) + waitBeforeTotpCodeMs(intoStep(PERIOD_MS - 1), PREVIOUS_STEP);

    expect(totpStepAt(madeAt)).toBe(totpStepAt(STEP_START_MS) + 1);
  });
});
