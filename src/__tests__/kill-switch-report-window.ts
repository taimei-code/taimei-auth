import { KILL_SWITCH_REPORT_INTERVAL_MS } from "../auth-plugins/mfa-challenge";

let windowsHandedOut = 0;

export const nextKillSwitchReportWindow = (): number =>
  Date.now() + ++windowsHandedOut * 3 * KILL_SWITCH_REPORT_INTERVAL_MS;
