import type { Role } from "./types.js";
import { authHostUrlReturningToService, type ReturnToServiceOptions } from "./url-builder.js";

export const TESTING_PATH = "/testing/v1";

export const DEV_HOME_PATH = "/dev-home";

export type BuildDevHomeUrlOptions = ReturnToServiceOptions;

export const buildDevHomeUrl = (opts: BuildDevHomeUrlOptions): string =>
  authHostUrlReturningToService(opts, DEV_HOME_PATH).toString();

export type SignedInUserRequest = {
  name?: string;
  companies: readonly (
    | { name?: string; role: Role; companyId?: never }
    | { companyId: string; role: Role; name?: never }
  )[];
  returnTo: string;
};

export type SignedInUser = {
  userId: string;
  email: string;
  companyIds: string[];
  loginUrl: string;
};

export type SetCurrentCompanyRequest = { userId: string; companyId: string };

const post = async <T>(authBaseUrl: string, path: string, body: unknown): Promise<T> => {
  const response = await fetch(new URL(`${TESTING_PATH}${path}`, authBaseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`taimei-auth testing ${path} failed with ${response.status}`);
  }
  return (await response.json()) as T;
};

export const createTestingClient = (authBaseUrl: string) => ({
  createSignedInUser: (request: SignedInUserRequest) =>
    post<SignedInUser>(authBaseUrl, "/signed-in-users", request),
  setCurrentCompany: (request: SetCurrentCompanyRequest) =>
    post<{ ok: true }>(authBaseUrl, "/current-company", request),
});
