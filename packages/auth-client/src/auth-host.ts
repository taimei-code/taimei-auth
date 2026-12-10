import type { SessionData } from "./types";

export { COMPANY_ID_PATTERN } from "./company-id";

export const AUTH_RPC_PATH = "/rpc";
export const MAGIC_LINK_EXPIRES_IN_SECONDS = 300;

export const isJustSignedUp = (data: SessionData, now: number = Date.now()): boolean =>
  now - Date.parse(data.user.createdAt) < MAGIC_LINK_EXPIRES_IN_SECONDS * 1000;
