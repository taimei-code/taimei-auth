import { TOTP_PERIOD_SECONDS, TOTP_WINDOW_STEPS } from "../src/mfa/totp/totp-parameters";

const PERIOD_MS = TOTP_PERIOD_SECONDS * 1000;

export const SERVER_READS_CLOCK_WITHIN_MS = 5_000;

export const totpStepAt = (nowMs: number): number => Math.floor(nowMs / PERIOD_MS);

export const acceptedForMs = (nowMs: number, stepOffset: number): number =>
  PERIOD_MS - (nowMs % PERIOD_MS) + (stepOffset + TOTP_WINDOW_STEPS) * PERIOD_MS;

export const waitBeforeTotpCodeMs = (nowMs: number, stepOffset: number): number =>
  acceptedForMs(nowMs, stepOffset) < SERVER_READS_CLOCK_WITHIN_MS
    ? PERIOD_MS - (nowMs % PERIOD_MS)
    : 0;
