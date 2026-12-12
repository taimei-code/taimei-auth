import type { Role } from "@taimei-code/auth-client";

export const TESTING_PATH = "/testing/v1";

export const DEV_HOME_PATH = "/dev-home";

export type BuildDevHomeUrlOptions = { authBaseUrl: string; service: string; returnTo: string };

export const buildDevHomeUrl = (opts: BuildDevHomeUrlOptions): string => {
  const url = new URL(`${opts.authBaseUrl.replace(/\/$/, "")}${DEV_HOME_PATH}`);
  url.searchParams.set("service_name", opts.service);
  url.searchParams.set("redirect_url", opts.returnTo);
  return url.toString();
};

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

const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isSignedInUser = (value: unknown): value is SignedInUser =>
  typeof fieldOf(value, "userId") === "string" &&
  typeof fieldOf(value, "email") === "string" &&
  isStringArray(fieldOf(value, "companyIds")) &&
  typeof fieldOf(value, "loginUrl") === "string";

const isOk = (value: unknown): value is { ok: true } => fieldOf(value, "ok") === true;

const post = async <T>(
  authBaseUrl: string,
  path: string,
  body: unknown,
  isExpected: (value: unknown) => value is T,
): Promise<T> => {
  const response = await fetch(new URL(`${TESTING_PATH}${path}`, authBaseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`taimei-auth testing ${path} failed with ${response.status}`);
  }
  const parsed: unknown = await response.json();
  if (!isExpected(parsed)) {
    throw new Error(`taimei-auth testing ${path} returned an unexpected body`);
  }
  return parsed;
};

export const createTestingClient = (authBaseUrl: string) => ({
  createSignedInUser: (request: SignedInUserRequest) =>
    post(authBaseUrl, "/signed-in-users", request, isSignedInUser),
  setCurrentCompany: (request: SetCurrentCompanyRequest) =>
    post(authBaseUrl, "/current-company", request, isOk),
});
