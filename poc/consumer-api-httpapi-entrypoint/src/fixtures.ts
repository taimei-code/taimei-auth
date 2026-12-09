export const SIGNED_IN_COOKIE =
  "__Secure-better-auth.session_token=poc-token.sig%2Bnature%3D%3D; other=1";

export const FAULT_COOKIE_NAME = "poc-fault";

export const FAULTS = ["defect", "slow", "bad-body", "redirect", "missing-route"] as const;

export type Fault = (typeof FAULTS)[number];

export const faultCookie = (fault: Fault) => `${FAULT_COOKIE_NAME}=${fault}`;

export const faultOf = (cookie: string | null | undefined): Fault | undefined =>
  FAULTS.find((fault) => cookie === faultCookie(fault));

export const SERVED_BY_HEADER = "x-poc-served-by";

export const ACTIVE_COMPANY = `cmp_${"a".repeat(24)}`;
export const DELETED_COMPANY = `cmp_${"D".repeat(24)}`;
export const UNKNOWN_COMPANY = `cmp_${"u".repeat(24)}`;
