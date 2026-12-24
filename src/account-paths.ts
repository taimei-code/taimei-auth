export const ACCOUNT_HOME_PATH = "/account";

export const ACCOUNT_SECURITY_PATH = "/account/security";

export const ACCOUNT_PAGE_PATHS = [ACCOUNT_HOME_PATH, ACCOUNT_SECURITY_PATH] as const;

export type AccountPagePath = (typeof ACCOUNT_PAGE_PATHS)[number];
